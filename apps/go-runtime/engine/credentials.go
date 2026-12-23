package engine

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

// Named credentials (step 7). The secret is decrypted in server
// memory at call time and injected into the outbound request; no
// method returns it. Destination is locked to the credential base
// URL origin, with the runtime's SSRF guards.

type credentialService struct {
	core *engineCore
}

type namedCredential struct {
	id            string
	name          string
	baseURL       string
	authType      string
	headerName    string
	secret        string
	configuration map[string]string
}

// credentialKeysFromEnvironment reads the same keyring the platform
// uses. Key values never leave this process.
func credentialKeysFromEnvironment(provided map[string][]byte) map[string][]byte {
	keys := map[string][]byte{}
	for id, key := range provided {
		if len(key) == 32 {
			keys[id] = key
		}
	}
	if raw := os.Getenv("METADRIVE_CREDENTIAL_KEYS"); raw != "" {
		var encoded map[string]string
		if json.Unmarshal([]byte(raw), &encoded) == nil {
			for id, value := range encoded {
				if key, err := base64.StdEncoding.DecodeString(value); err == nil && len(key) == 32 {
					keys[id] = key
				}
			}
		}
	}
	if legacy := os.Getenv("METADRIVE_CREDENTIAL_ENCRYPTION_KEY"); legacy != "" {
		if key, err := base64.StdEncoding.DecodeString(legacy); err == nil && len(key) == 32 {
			if _, exists := keys["legacy"]; !exists {
				keys["legacy"] = key
			}
		}
	}
	return keys
}

// decryptCredentialValue opens one AES-256-GCM blob:
// iv(12) || ciphertext || tag(16), the platform format.
func (core *engineCore) decryptCredentialValue(blob []byte, keyID string) (string, error) {
	if len(blob) == 0 {
		return "", nil
	}
	if keyID == "" {
		keyID = "legacy"
	}
	key, ok := core.credentialKeys[keyID]
	if !ok || len(key) != 32 {
		return "", &Error{Code: CodeUnavailable, Message: "Credential encryption key is unavailable"}
	}
	if len(blob) < 29 {
		return "", &Error{Code: CodeUnavailable, Message: "Credential value is corrupt"}
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	iv := blob[:12]
	tag := blob[len(blob)-16:]
	body := blob[12 : len(blob)-16]
	sealed := append(append([]byte{}, body...), tag...)
	plain, err := gcm.Open(nil, iv, sealed, nil)
	if err != nil {
		return "", &Error{Code: CodeUnavailable, Message: "Credential value cannot be decrypted"}
	}
	return string(plain), nil
}

func (service *credentialService) loadByName(ctx context.Context, session Session, name string) (*namedCredential, error) {
	if !service.core.postgres() {
		memory, ok := service.core.memory.credentials[name]
		if !ok {
			return nil, &Error{Code: CodeUnavailable, Message: "Named Credential unavailable"}
		}
		return &namedCredential{
			name: name, baseURL: memory.BaseURL, authType: memory.AuthType,
			headerName: memory.HeaderName, secret: memory.Secret,
			configuration: memory.Configuration,
		}, nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT id, name, base_url, auth_type, header_name, secret_ciphertext,
  configuration_ciphertext, encryption_key_id
FROM md_named_credentials
WHERE tenant_id = $1 AND name = $2 AND enabled = true AND protocol = 'HTTPS'`,
		session.tenantID, name)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &Error{Code: CodeUnavailable, Message: "HTTPS credential unavailable"}
	}
	row := rows[0]
	credential := &namedCredential{
		id: rowString(row, "id"), name: rowString(row, "name"),
		baseURL: rowString(row, "base_url"), authType: rowString(row, "auth_type"),
		headerName: rowString(row, "header_name"), configuration: map[string]string{},
	}
	keyID := rowString(row, "encryption_key_id")
	if blob, ok := row["secret_ciphertext"].([]byte); ok && len(blob) > 0 {
		secret, err := service.core.decryptCredentialValue(blob, keyID)
		if err != nil {
			return nil, err
		}
		credential.secret = secret
	}
	if blob, ok := row["configuration_ciphertext"].([]byte); ok && len(blob) > 0 {
		plain, err := service.core.decryptCredentialValue(blob, keyID)
		if err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(plain), &credential.configuration)
	}
	return credential, nil
}

func (service *credentialService) requireUse(ctx context.Context, session Session) error {
	if err := service.core.services.Permissions.Require(ctx, session, "NamedCredential", PermissionRead); err != nil {
		return err
	}
	return service.core.services.Permissions.Require(ctx, session, "HTTPCallout", PermissionExecute)
}

// Callout runs one connector operation through the connector
// registry (connectors.go), copying main runActionCallout.
func (service *credentialService) Callout(ctx context.Context, session Session, operation string, fields map[string]Value, idempotencyKey string) (CalloutResult, error) {
	if err := service.requireUse(ctx, session); err != nil {
		return CalloutResult{}, err
	}
	return service.runConnectorCallout(ctx, session, operation, fields, idempotencyKey)
}

func (service *credentialService) SendMessage(ctx context.Context, session Session, channel Channel, credentialName string, arguments []string, idempotencyKey string) (int, error) {
	send := func() (int, error) {
		return service.sendMessageNow(ctx, session, channel, credentialName, arguments, idempotencyKey)
	}
	if queue := postCommitFrom(ctx); queue != nil {
		// Inside an action: queue for after commit, in order.
		var status int
		queue.add(func() error {
			var err error
			status, err = send()
			return err
		})
		return status, nil
	}
	return send()
}

func (service *credentialService) sendMessageNow(ctx context.Context, session Session, channel Channel, credentialName string, arguments []string, idempotencyKey string) (int, error) {
	if err := service.requireUse(ctx, session); err != nil {
		return 0, err
	}
	minimum := 2
	if channel == ChannelEmail {
		minimum = 3
	}
	maximum := minimum + 20
	if channel == ChannelSMS {
		maximum = 2
	}
	if len(arguments) < minimum || len(arguments) > maximum {
		return 0, &Error{Code: CodeValidation, Message: "Invalid communication formula"}
	}
	for _, argument := range arguments {
		if strings.TrimSpace(argument) == "" || len(argument) > 32768 {
			return 0, &Error{Code: CodeValidation, Message: "Invalid communication formula arguments"}
		}
	}
	credential, err := service.loadByName(ctx, session, credentialName)
	if err != nil {
		return 0, err
	}
	prefix := "public_" + strings.ToLower(string(channel))
	path := credential.configuration[prefix+"Path"]
	body := credential.configuration[prefix+"Body"]
	if path == "" || !strings.HasPrefix(strings.TrimSpace(body), "{") {
		return 0, &Error{Code: CodeUnavailable,
			Message: "Configure " + prefix + "Path and " + prefix + "Body on the Named Credential"}
	}
	variables := map[string]string{
		"to": arguments[0], "recipient": arguments[0],
		"message": arguments[minimum-1], "body": arguments[minimum-1],
	}
	if channel == ChannelEmail {
		variables["subject"] = arguments[1]
	}
	maxBody := 32768
	for index, attachment := range arguments[minimum:] {
		name := fmt.Sprintf("attachment%d", index+1)
		if !strings.Contains(body, "{!"+name+"}") {
			return 0, &Error{Code: CodeValidation,
				Message: "Provider mapping must include " + name}
		}
		if strings.HasPrefix(attachment, "asset:") {
			content, fileName, err := service.readTenantAsset(ctx, session, strings.TrimPrefix(attachment, "asset:"))
			if err != nil {
				return 0, err
			}
			variables[name] = content
			variables[fmt.Sprintf("attachmentName%d", index+1)] = fileName
			variables[fmt.Sprintf("attachmentMimeType%d", index+1)] = "application/pdf"
			maxBody = 8 * 1024 * 1024
		} else {
			variables[name] = attachment
		}
	}
	result, err := service.callCredentialLoaded(ctx, session, credential, "POST", path, body, variables, idempotencyKey, maxBody)
	if err != nil {
		return 0, err
	}
	if result.Status < 200 || result.Status >= 300 {
		return result.Status, &Error{Code: CodeUnavailable, Message: "Provider rejected communication"}
	}
	return result.Status, nil
}

func (service *credentialService) readTenantAsset(ctx context.Context, session Session, assetID string) (string, string, error) {
	if !service.core.postgres() {
		return "", "", &Error{Code: CodeUnavailable, Message: "Tenant files are unavailable in memory mode"}
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT name, content_type, content FROM md_tenant_media_assets
WHERE tenant_id = $1 AND id = $2`, session.tenantID, assetID)
	if err != nil {
		return "", "", err
	}
	if len(rows) == 0 || rowString(rows[0], "content_type") != "application/pdf" {
		return "", "", &Error{Code: CodeValidation, Message: "Unsupported action attachment type"}
	}
	content, _ := rows[0]["content"].([]byte)
	return base64.StdEncoding.EncodeToString(content), rowString(rows[0], "name"), nil
}

func (service *credentialService) ConnectedNames(ctx context.Context, session Session) ([]string, error) {
	if !service.core.postgres() {
		names := make([]string, 0, len(service.core.memory.credentials))
		for name := range service.core.memory.credentials {
			names = append(names, name)
		}
		return names, nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT name FROM md_named_credentials
WHERE tenant_id = $1 AND enabled = true AND protocol = 'HTTPS'
  AND (secret_ciphertext IS NOT NULL OR configuration_ciphertext IS NOT NULL OR auth_type = 'None')
ORDER BY name`, session.tenantID)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(rows))
	for _, row := range rows {
		names = append(names, rowString(row, "name"))
	}
	return names, nil
}

func (service *credentialService) callCredential(ctx context.Context, session Session, credentialName, method, path, body string, variables map[string]string, idempotencyKey string, maxBody int) (CalloutResult, error) {
	credential, err := service.loadByName(ctx, session, credentialName)
	if err != nil {
		return CalloutResult{}, err
	}
	return service.callCredentialLoaded(ctx, session, credential, method, path, body, variables, idempotencyKey, maxBody)
}

var templatePattern = regexp.MustCompile(`\{!([A-Za-z][A-Za-z0-9_]*)\}`)

func substituteTemplate(template string, variables map[string]string, configuration map[string]string) (string, error) {
	var failure error
	result := templatePattern.ReplaceAllStringFunc(template, func(match string) string {
		name := templatePattern.FindStringSubmatch(match)[1]
		if value, ok := variables[name]; ok {
			return value
		}
		if strings.HasPrefix(name, "public_") {
			if value, ok := configuration[name]; ok {
				return value
			}
		}
		failure = &Error{Code: CodeValidation, Message: "Unknown template variable " + name}
		return match
	})
	return result, failure
}

// callCredentialLoaded makes the outbound request with the runtime's
// destination locking and SSRF guards. The secret is injected here
// and nowhere else.
func (service *credentialService) callCredentialLoaded(ctx context.Context, session Session, credential *namedCredential, method, path, body string, variables map[string]string, idempotencyKey string, maxBody int) (CalloutResult, error) {
	return service.callCredentialLoadedWithHeaders(ctx, session, credential, method, path, "", body, "", variables, idempotencyKey, maxBody)
}

var (
	connectorHeaderNamePattern  = regexp.MustCompile(`(?i)^X-[a-z0-9-]+$`)
	connectorVersionHeaderValue = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	stripeVersionHeaderValue    = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}(?:\.[a-z]{1,30})?$`)
	connectorPartnerHeaderValue = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)
)

// connectorHeaders parses an operation headers template, copying
// main named-credential-service allowlist: X-* headers, provider
// version headers (Revolut/Square/Dojo) and partner-id headers
// (Dojo software-house/reseller, PayPal request id).
func connectorHeaders(template string, variables map[string]string, configuration map[string]string) (map[string]string, error) {
	headers := map[string]string{}
	if strings.TrimSpace(template) == "" {
		return headers, nil
	}
	for _, line := range strings.Split(strings.ReplaceAll(template, "\r\n", "\n"), "\n") {
		colon := strings.Index(line, ":")
		if colon < 1 {
			return nil, &Error{Code: CodeValidation, Message: "Invalid HTTP header"}
		}
		name := strings.TrimSpace(line[:colon])
		value, err := substituteTemplate(strings.TrimSpace(line[colon+1:]), variables, configuration)
		if err != nil {
			return nil, err
		}
		lower := strings.ToLower(name)
		allowed := connectorHeaderNamePattern.MatchString(name) ||
			((lower == "revolut-api-version" || lower == "square-version" || lower == "version") &&
				connectorVersionHeaderValue.MatchString(value)) ||
			(lower == "stripe-version" && stripeVersionHeaderValue.MatchString(value)) ||
			((lower == "software-house-id" || lower == "reseller-id" || lower == "paypal-request-id" ||
				lower == "idempotencykey") &&
				connectorPartnerHeaderValue.MatchString(value))
		if !allowed || strings.ContainsAny(value, "\r\n") {
			return nil, &Error{Code: CodeValidation, Message: "Restricted HTTP header"}
		}
		headers[name] = value
	}
	return headers, nil
}

func (service *credentialService) callCredentialLoadedWithHeaders(ctx context.Context, session Session, credential *namedCredential, method, path, headersTemplate, body, bodyFormat string, variables map[string]string, idempotencyKey string, maxBody int) (CalloutResult, error) {
	if method == "" {
		method = "GET"
	}
	switch method {
	case "GET", "POST", "PUT", "PATCH", "DELETE":
	default:
		return CalloutResult{}, &Error{Code: CodeValidation, Message: "Invalid callout method"}
	}
	if strings.HasPrefix(path, "/") || strings.Contains(path, "\\") || len(path) > 2048 {
		return CalloutResult{}, &Error{Code: CodeValidation, Message: "Invalid callout path"}
	}
	resolvedPath, err := substituteTemplate(path, variables, credential.configuration)
	if err != nil {
		return CalloutResult{}, err
	}
	resolvedBody, err := substituteTemplate(body, variables, credential.configuration)
	if err != nil {
		return CalloutResult{}, err
	}
	contentType := "application/json"
	if bodyFormat == "form" && resolvedBody != "" {
		contentType = "application/x-www-form-urlencoded"
		if resolvedBody, err = formEncodeBody(resolvedBody); err != nil {
			return CalloutResult{}, err
		}
	}
	if len(resolvedBody) > maxBody {
		return CalloutResult{}, &Error{Code: CodeValidation, Message: "Callout body is too large"}
	}
	base, err := url.Parse(credential.baseURL)
	if err != nil || base.Host == "" || base.User != nil || base.Fragment != "" {
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "Credential base URL is invalid"}
	}
	if base.Scheme != "https" && !service.core.allowInsecureCallouts {
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "Credential base URL must be https"}
	}
	if base.Port() != "" && base.Port() != "443" && !service.core.allowInsecureCallouts {
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "Credential base URL port is not allowed"}
	}
	if !strings.HasSuffix(base.Path, "/") {
		base.Path += "/"
	}
	destination, err := base.Parse(resolvedPath)
	if err != nil || destination.Scheme != base.Scheme || destination.Host != base.Host ||
		destination.User != nil || destination.Fragment != "" {
		return CalloutResult{}, &Error{Code: CodeValidation, Message: "Callout destination escapes the credential base URL"}
	}
	if !service.core.allowInsecureCallouts {
		if err := guardPublicHost(ctx, destination.Hostname()); err != nil {
			return CalloutResult{}, err
		}
	}
	var bodyReader io.Reader
	if resolvedBody != "" && method != "GET" {
		bodyReader = strings.NewReader(resolvedBody)
	}
	requestContext, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(requestContext, method, destination.String(), bodyReader)
	if err != nil {
		return CalloutResult{}, err
	}
	extraHeaders, err := connectorHeaders(headersTemplate, variables, credential.configuration)
	if err != nil {
		return CalloutResult{}, err
	}
	request.Header.Set("Accept", "application/json")
	for name, value := range extraHeaders {
		request.Header.Set(name, value)
	}
	if bodyReader != nil {
		request.Header.Set("Content-Type", contentType)
	}
	if method != "GET" && idempotencyKey != "" {
		request.Header.Set("Idempotency-Key", idempotencyKey)
	}
	if err := service.injectAuth(ctx, session, credential, request); err != nil {
		return CalloutResult{}, err
	}
	response, err := service.core.httpClient.Do(request)
	if err != nil {
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "HTTP Callout failed", Cause: err}
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 65537))
	if err != nil {
		return CalloutResult{}, err
	}
	if len(content) > 65536 {
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "HTTP Callout response is too large"}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		reason, code := refusalReason(content)
		return CalloutResult{Status: response.StatusCode},
			&Error{Code: CodeUnavailable, Message: fmt.Sprintf("HTTP Callout failed with status %d", response.StatusCode),
				Cause: &calloutRefusal{reason: reason, code: code}}
	}
	bodyText := string(content)
	if len(bodyText) > 4096 {
		bodyText = bodyText[:4096]
	}
	var parsed Value = bodyText
	var jsonValue any
	// Parse the whole reply: a cut-off JSON would lose the payment status.
	if json.Unmarshal(content, &jsonValue) == nil {
		parsed = jsonValue
	}
	return CalloutResult{Status: response.StatusCode, Body: parsed}, nil
}

var apiKeyHeaderPattern = regexp.MustCompile(`(?i)^(?:X-[a-z0-9-]+|api-key)$`)
var authSchemePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]*$`)

func (service *credentialService) injectAuth(ctx context.Context, session Session, credential *namedCredential, request *http.Request) error {
	switch credential.authType {
	case "", "None":
		return nil
	case "Bearer":
		request.Header.Set("Authorization", "Bearer "+credential.secret)
	case "Basic":
		value := credential.secret
		if username := credential.configuration["username"]; username != "" &&
			!strings.HasPrefix(value, username+":") {
			value = username + ":" + value
		}
		request.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(value)))
	case "API Key":
		if !apiKeyHeaderPattern.MatchString(credential.headerName) {
			return &Error{Code: CodeUnavailable, Message: "Credential API key header is invalid"}
		}
		request.Header.Set(credential.headerName, credential.secret)
	case "Authorization Scheme":
		if !authSchemePattern.MatchString(credential.headerName) {
			return &Error{Code: CodeUnavailable, Message: "Credential authorization scheme is invalid"}
		}
		request.Header.Set("Authorization", credential.headerName+" "+credential.secret)
	case "OAuth Client Credentials":
		token, err := service.oauthClientCredentialsToken(ctx, credential)
		if err != nil {
			return err
		}
		request.Header.Set("Authorization", "Bearer "+token)
	case "OAuth Authorization Code":
		return &Error{Code: CodeUnavailable,
			Message: "OAuth authorization-code credentials are not ported to GO Publish yet"}
	default:
		return &Error{Code: CodeUnavailable, Message: "Unknown credential auth type"}
	}
	return nil
}

func (service *credentialService) oauthClientCredentialsToken(ctx context.Context, credential *namedCredential) (string, error) {
	tokenPath := credential.configuration["tokenPath"]
	clientID := credential.configuration["clientId"]
	if tokenPath == "" || clientID == "" || strings.HasPrefix(tokenPath, "/") ||
		strings.ContainsAny(tokenPath, "?#") {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth credential is not configured"}
	}
	base, err := url.Parse(credential.baseURL)
	if err != nil {
		return "", err
	}
	if !strings.HasSuffix(base.Path, "/") {
		base.Path += "/"
	}
	destination, err := base.Parse(tokenPath)
	if err != nil || destination.Host != base.Host {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token destination is invalid"}
	}
	if !service.core.allowInsecureCallouts {
		if err := guardPublicHost(ctx, destination.Hostname()); err != nil {
			return "", err
		}
	}
	form := url.Values{"grant_type": {"client_credentials"}}
	if scope := credential.configuration["scope"]; scope != "" {
		form.Set("scope", scope)
	}
	requestContext, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(requestContext, "POST", destination.String(),
		strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Authorization", "Basic "+
		base64.StdEncoding.EncodeToString([]byte(clientID+":"+credential.secret)))
	response, err := service.core.httpClient.Do(request)
	if err != nil {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token request failed", Cause: err}
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 8193))
	if err != nil || len(content) > 8192 || response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token request failed"}
	}
	var token struct {
		AccessToken string `json:"access_token"`
		TokenType   string `json:"token_type"`
	}
	if json.Unmarshal(content, &token) != nil || token.AccessToken == "" ||
		len(token.AccessToken) > 8192 || !strings.EqualFold(token.TokenType, "bearer") {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token response is invalid"}
	}
	return token.AccessToken, nil
}

// guardPublicHost rejects IP literals, localhost and any name that
// resolves to a non-public address, as the runtime transport does.
func guardPublicHost(ctx context.Context, host string) error {
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".local") ||
		net.ParseIP(host) != nil {
		return &Error{Code: CodeValidation, Message: "Callout host is not allowed"}
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil || len(addresses) == 0 {
		return &Error{Code: CodeUnavailable, Message: "Callout host cannot be resolved"}
	}
	for _, address := range addresses {
		if !isPublicIP(address.IP) {
			return &Error{Code: CodeValidation, Message: "Callout host is not allowed"}
		}
	}
	return nil
}

func isPublicIP(ip net.IP) bool {
	if ip4 := ip.To4(); ip4 != nil {
		switch {
		case ip4[0] == 0, ip4[0] == 10, ip4[0] == 127, ip4[0] >= 224:
			return false
		case ip4[0] == 169 && ip4[1] == 254:
			return false
		case ip4[0] == 172 && ip4[1] >= 16 && ip4[1] <= 31:
			return false
		case ip4[0] == 192 && ip4[1] == 168:
			return false
		case ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127:
			return false
		case ip4[0] == 198 && (ip4[1] == 18 || ip4[1] == 19):
			return false
		case ip4[0] == 192 && ip4[1] == 0:
			return false
		case ip4[0] == 198 && ip4[1] == 51:
			return false
		case ip4[0] == 203 && ip4[1] == 0:
			return false
		}
		return true
	}
	ip16 := ip.To16()
	if ip16 == nil {
		return false
	}
	// Reject unspecified, loopback, link-local, unique-local,
	// multicast and IPv4-mapped forms.
	if ip.IsUnspecified() || ip.IsLoopback() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsPrivate() {
		return false
	}
	return true
}
