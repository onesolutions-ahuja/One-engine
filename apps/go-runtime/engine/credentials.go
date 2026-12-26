package engine

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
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
		return nil, &Error{Code: CodeUnavailable, Message: "Named Credential unavailable"}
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

// connectorDefaults adds the settings an installed connector declares for this
// credential, where nobody has set or removed them.
func (service *credentialService) connectorDefaults(ctx context.Context, session Session, credential *namedCredential) error {
	if !service.core.postgres() {
		return nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT f.field_api, f.default_value FROM md_connector_app_fields f
JOIN md_app_installations a ON a.tenant_id = f.tenant_id AND a.app_id = f.app_id
WHERE f.tenant_id = $1 AND f.credential_name = $2`, session.tenantID, credential.name)
	if err != nil {
		return err
	}
	removed := strings.Split(credential.configuration["__removedPublicFields"], ",")
	for _, row := range rows {
		name := rowString(row, "field_api")
		if _, set := credential.configuration[name]; !set && !slices.Contains(removed, name) && publicSettingPattern.MatchString(name) {
			credential.configuration[name] = rowString(row, "default_value")
		}
	}
	return nil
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
	if till := service.core.till; till != nil { // its keys are only on the platform
		return till.doOnPlatform(ctx, session, tillWork{Kind: "callout", Operation: operation, Fields: fields, Key: idempotencyKey})
	}
	return service.runConnectorCallout(ctx, session, operation, fields, idempotencyKey)
}

func (service *credentialService) SendMessage(ctx context.Context, session Session, channel Channel, credentialName string, arguments []string, idempotencyKey string) (int, error) {
	send := func() (int, error) {
		return service.sendMessageNow(ctx, session, channel, credentialName, arguments, idempotencyKey)
	}
	if queue := postCommitFrom(ctx); queue != nil {
		// Inside an action: queue for after commit, in order. The action's
		// transaction is closed by then: the server's own connection sends.
		if service.core.outer != nil {
			service = &credentialService{core: service.core.outer}
		}
		var status int
		queue.add(func() error {
			var err error
			if status, err = send(); err != nil {
				return fmt.Errorf("%s: %w", channel, err)
			}
			return nil
		})
		return status, nil
	}
	return send()
}

func (service *credentialService) sendMessageNow(ctx context.Context, session Session, channel Channel, credentialName string, arguments []string, idempotencyKey string) (int, error) {
	if till := service.core.till; till != nil {
		result, err := till.doOnPlatform(ctx, session, tillWork{Kind: "message", Channel: string(channel), Credential: credentialName, Arguments: arguments, Key: idempotencyKey})
		return result.Status, err
	}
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
	if err := service.connectorDefaults(ctx, session, credential); err != nil {
		return 0, err
	}
	prefix := "public_" + strings.ToLower(string(channel))
	path := credential.configuration[prefix+"Path"]
	body := credential.configuration[prefix+"Body"]
	if path == "" || !strings.HasPrefix(strings.TrimSpace(body), "{") {
		return 0, &Error{Code: CodeUnavailable,
			Message: "Configure " + prefix + "Path and " + prefix + "Body on the Named Credential"}
	}
	variables := map[string]Value{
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

func (service *credentialService) callCredential(ctx context.Context, session Session, credentialName, method, path, body string, variables map[string]Value, idempotencyKey string, maxBody int) (CalloutResult, error) {
	if till := service.core.till; till != nil {
		return till.doOnPlatform(ctx, session, tillWork{Kind: "http", Credential: credentialName, Method: method, Path: path, Body: body, Fields: variables, Key: idempotencyKey, MaxBody: maxBody})
	}
	credential, err := service.loadByName(ctx, session, credentialName)
	if err != nil {
		return CalloutResult{}, err
	}
	return service.callCredentialLoaded(ctx, session, credential, method, path, body, variables, idempotencyKey, maxBody)
}

var (
	templatePattern      = regexp.MustCompile(`\{!([A-Za-z_$][A-Za-z0-9_$.]*)\}`)
	wholeTemplatePattern = regexp.MustCompile(`^\{!([A-Za-z_$][A-Za-z0-9_$.]*)\}$`)
	publicSettingPattern = regexp.MustCompile(`^public_[A-Za-z][A-Za-z0-9_]*$`)
	secretSettingPattern = regexp.MustCompile(`(?i)(secret|token|password|passphrase|private|pin|credential|authorization|api_?key)`)
	mappingNamePattern   = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,99}$`)
)

// templateValue is one blank of a template: a value of the call, or a public
// setting of the Named Credential.
func templateValue(name string, variables map[string]Value, configuration map[string]string) (Value, error) {
	if strings.HasPrefix(name, "public_") {
		if value := configuration[name]; value != "" && publicSettingPattern.MatchString(name) && !secretSettingPattern.MatchString(name) {
			return value, nil
		}
		return nil, &Error{Code: CodeValidation, Message: "Required Named Credential public setting is unavailable: " + name}
	}
	value, known := variables[name]
	if !known {
		return nil, &Error{Code: CodeValidation, Message: "Unknown HTTP Callout resource"}
	}
	return value, nil
}

func substituteTemplate(template string, variables map[string]Value, configuration map[string]string) (string, error) {
	var failure error
	result := templatePattern.ReplaceAllStringFunc(template, func(match string) string {
		value, err := templateValue(templatePattern.FindStringSubmatch(match)[1], variables, configuration)
		if err != nil {
			failure = err
			return match
		}
		return calloutText(value)
	})
	return result, failure
}

// substituteBody fills in a request body. A JSON body is filled in value by
// value, so a quote or a new line in a message stays inside its own text, and
// a number stays a number ("{!AmountMinor}" is sent as 1250).
func substituteBody(template string, variables map[string]Value, configuration map[string]string) (string, error) {
	trimmed := strings.TrimSpace(template)
	if trimmed == "" {
		return "", nil
	}
	if trimmed[0] != '{' && trimmed[0] != '[' {
		return substituteTemplate(template, variables, configuration)
	}
	decoder := json.NewDecoder(strings.NewReader(template))
	decoder.UseNumber()
	var parsed any
	if err := decoder.Decode(&parsed); err != nil {
		return "", &Error{Code: CodeValidation, Message: "Invalid HTTP mapping JSON"}
	}
	nodes := 0
	var fill func(value any, depth int) (any, error)
	fill = func(value any, depth int) (any, error) {
		if nodes++; nodes > 500 || depth > 8 {
			return nil, &Error{Code: CodeValidation, Message: "HTTP mapping exceeds limits"}
		}
		var err error
		switch typed := value.(type) {
		case string:
			if whole := wholeTemplatePattern.FindStringSubmatch(typed); whole != nil {
				return templateValue(whole[1], variables, configuration)
			}
			return substituteTemplate(typed, variables, configuration)
		case []any:
			for index := range typed {
				if typed[index], err = fill(typed[index], depth+1); err != nil {
					return nil, err
				}
			}
		case map[string]any:
			for name := range typed {
				if !mappingNamePattern.MatchString(name) {
					return nil, &Error{Code: CodeValidation, Message: "Invalid HTTP mapping property name"}
				}
				if typed[name], err = fill(typed[name], depth+1); err != nil {
					return nil, err
				}
			}
		}
		return value, nil
	}
	filled, err := fill(parsed, 0)
	if err != nil {
		return "", err
	}
	var text strings.Builder
	encoder := json.NewEncoder(&text)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(filled); err != nil {
		return "", err
	}
	return strings.TrimSpace(text.String()), nil
}

// callCredentialLoaded makes the outbound request with the runtime's
// destination locking and SSRF guards. The secret is injected here
// and nowhere else.
func (service *credentialService) callCredentialLoaded(ctx context.Context, session Session, credential *namedCredential, method, path, body string, variables map[string]Value, idempotencyKey string, maxBody int) (CalloutResult, error) {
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
func connectorHeaders(template string, variables map[string]Value, configuration map[string]string) (map[string]string, error) {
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

func (service *credentialService) callCredentialLoadedWithHeaders(ctx context.Context, session Session, credential *namedCredential, method, path, headersTemplate, body, bodyFormat string, variables map[string]Value, idempotencyKey string, maxBody int) (CalloutResult, error) {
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
	resolvedBody, err := substituteBody(body, variables, credential.configuration)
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
	call := integrationCall{provider: credential.name, credentialID: credential.id, method: method,
		endpoint: destination.Scheme + "://" + destination.Host + destination.Path, started: time.Now()}
	if bodyReader != nil {
		call.requestBytes = len(resolvedBody)
	}
	response, err := service.core.httpClient.Do(request)
	if err != nil {
		service.core.logIntegration(session, call, "network_error", "NETWORK_ERROR")
		return CalloutResult{}, &Error{Code: CodeUnavailable, Message: "HTTP Callout failed", Cause: err}
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 65537))
	call.status, call.responseBytes = response.StatusCode, len(content)
	if err != nil {
		service.core.logIntegration(session, call, "network_error", "NETWORK_ERROR")
		return CalloutResult{}, err
	}
	if response.StatusCode >= 200 && response.StatusCode < 300 {
		service.core.logIntegration(session, call, "success", "")
	} else {
		service.core.logIntegration(session, call, "http_error", fmt.Sprintf("HTTP_STATUS_%d", response.StatusCode))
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
		token, err := service.oauthUserToken(ctx, session, credential)
		if err != nil {
			return err
		}
		request.Header.Set("Authorization", "Bearer "+token)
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

// oauthUserToken is the token a person gave this credential, renewed when it
// runs out within a minute (OAuthAuthorizationService.bearerToken).
func (service *credentialService) oauthUserToken(ctx context.Context, session Session, credential *namedCredential) (string, error) {
	if !service.core.postgres() {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth credential is not authorized"}
	}
	querier := service.core.querierFor(ctx)
	rows, err := querier.query(ctx, `
SELECT key_id, access_ciphertext, refresh_ciphertext, expires_at > now() + interval '1 minute' AS usable
FROM md_credential_oauth_tokens WHERE tenant_id = $1 AND credential_id = $2`, session.tenantID, credential.id)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth credential is not authorized"}
	}
	keyID := rowString(rows[0], "key_id")
	open := func(name string) (string, error) {
		blob, _ := rows[0][name].([]byte)
		return service.core.decryptCredentialValue(blob, keyID)
	}
	if usable, _ := rows[0]["usable"].(bool); usable {
		return open("access_ciphertext")
	}
	previous, err := open("refresh_ciphertext")
	if err != nil {
		return "", err
	}
	if previous == "" {
		return "", &Error{Code: CodeUnavailable, Message: "OAuth refresh token is unavailable"}
	}
	destination, err := url.Parse(credential.configuration["tokenUrl"])
	if err != nil || destination.Host == "" || destination.Scheme != "https" && !service.core.allowInsecureCallouts {
		return "", &Error{Code: CodeUnavailable, Message: "Invalid OAuth configuration"}
	}
	if !service.core.allowInsecureCallouts {
		if err := guardPublicHost(ctx, destination.Hostname()); err != nil {
			return "", err
		}
	}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {previous}}.Encode()
	requestContext, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(requestContext, "POST", destination.String(), strings.NewReader(form))
	if err != nil {
		return "", err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Authorization", "Basic "+
		base64.StdEncoding.EncodeToString([]byte(credential.configuration["clientId"]+":"+credential.secret)))
	call := integrationCall{provider: "OAuth Token Endpoint", credentialID: credential.id, method: "POST",
		endpoint: destination.Scheme + "://" + destination.Host + destination.Path, started: time.Now(), requestBytes: len(form)}
	response, err := service.core.httpClient.Do(request)
	if err != nil {
		service.core.logIntegration(session, call, "network_error", "NETWORK_ERROR")
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token exchange failed", Cause: err}
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 8193))
	call.status, call.responseBytes = response.StatusCode, len(content)
	if err != nil || len(content) > 8192 || response.StatusCode < 200 || response.StatusCode >= 300 {
		service.core.logIntegration(session, call, "http_error", fmt.Sprintf("HTTP_STATUS_%d", response.StatusCode))
		return "", &Error{Code: CodeUnavailable, Message: "OAuth token exchange failed"}
	}
	service.core.logIntegration(session, call, "success", "")
	var fresh struct {
		AccessToken  string  `json:"access_token"`
		RefreshToken string  `json:"refresh_token"`
		TokenType    string  `json:"token_type"`
		ExpiresIn    float64 `json:"expires_in"`
	}
	if json.Unmarshal(content, &fresh) != nil || fresh.AccessToken == "" || !strings.EqualFold(fresh.TokenType, "bearer") ||
		fresh.ExpiresIn < 60 || fresh.ExpiresIn > 86400 {
		return "", &Error{Code: CodeUnavailable, Message: "Invalid OAuth token response"}
	}
	if fresh.RefreshToken == "" {
		fresh.RefreshToken = previous
	}
	access, newKey, err := service.core.encryptCredentialValue(fresh.AccessToken)
	if err != nil {
		return "", err
	}
	refresh, _, err := service.core.encryptCredentialValue(fresh.RefreshToken)
	if err != nil {
		return "", err
	}
	_, err = querier.exec(ctx, `
UPDATE md_credential_oauth_tokens SET key_id = $3, access_ciphertext = $4, refresh_ciphertext = $5,
  expires_at = now() + ($6::integer * interval '1 second'), updated_at = now()
WHERE tenant_id = $1 AND credential_id = $2`, session.tenantID, credential.id, newKey, access, refresh, int(fresh.ExpiresIn))
	return fresh.AccessToken, err
}

// encryptCredentialValue seals a value with the platform's active key.
func (core *engineCore) encryptCredentialValue(value string) ([]byte, string, error) {
	keyID := os.Getenv("METADRIVE_CREDENTIAL_ACTIVE_KEY_ID")
	if keyID == "" {
		keyID = "legacy"
	}
	key, ok := core.credentialKeys[keyID]
	if !ok {
		return nil, "", &Error{Code: CodeUnavailable, Message: "Credential encryption is not configured"}
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, "", err
	}
	iv := make([]byte, 12)
	if _, err := rand.Read(iv); err != nil {
		return nil, "", err
	}
	return append(iv, gcm.Seal(nil, iv, []byte(value), nil)...), keyID, nil
}

// integrationCall is one call to an outside service, for the Communication
// log. Only sizes, the address and the outcome: never the content.
type integrationCall struct {
	provider, credentialID, method, endpoint string
	started                                  time.Time
	status, requestBytes, responseBytes      int
}

// logIntegration hands the call to the platform's own log queue
// (IntegrationCommunicationOutbox). It never holds up or fails an action.
func (core *engineCore) logIntegration(session Session, call integrationCall, outcome, errorCode string) {
	root := core
	if core.outer != nil {
		root = core.outer
	}
	if !root.postgres() {
		return
	}
	id, err := newUUID()
	if err != nil {
		return
	}
	optional := func(text string) any {
		if text == "" {
			return nil
		}
		return text
	}
	var status any
	if call.status >= 100 && call.status <= 599 {
		status = call.status
	}
	took := time.Since(call.started).Milliseconds()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := root.database.exec(ctx, `
INSERT INTO md_communication_delivery_outbox (tenant_id, id, direction, transport, provider, credential_id, actor_user_id,
  endpoint, method, status_code, outcome, duration_ms, request_bytes, response_bytes, error_code, channel, name, sender,
  recipient, external_message_id, related_object, related_record_id, occurred_at)
VALUES ($1, $2, 'Outbound', 'HTTP', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'Other', $14, 'MetaDrive',
  '', $15, 'IntegrationApiCall', $16, now())`,
			session.tenantID, id, call.provider, optional(call.credentialID), optional(session.userID), call.endpoint, call.method,
			status, outcome, took, call.requestBytes, call.responseBytes, optional(errorCode),
			"Outbound API - "+call.provider, id, optional(call.credentialID)); err != nil {
			log.Printf("integration log: %v", err)
		}
	}()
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
