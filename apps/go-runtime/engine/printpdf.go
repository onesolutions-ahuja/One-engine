package engine

// Server-side print-template PDF render, ported from the main
// runtime's backend-print-template-pdf-service.ts +
// tenant-media-service.ts. The template is the published Print
// Template page from the tenant's GO package (same published
// page/version as immediate CREATEPDF, per main); logic is never
// read from SQL. Rendering is main's guaranteed vector fallback
// (Helvetica/Helvetica-Bold, text, geometry, solid fills, PNG/JPEG
// images) written directly as PDF 1.4 — no Chromium, no new
// dependency. The file is stored in md_tenant_media_assets exactly
// as main (Files create, quota, sha256, name
// "<template>-<recordId>.pdf") and the returned id is main's
// FileId/AssetRef "asset:<uuid>".

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var (
	printIdentifier = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	printUUID       = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	printAssetRef   = regexp.MustCompile(`(?i)^asset:([0-9a-f-]{36})$`)
	printFieldRef   = regexp.MustCompile(`^@(?:([A-Za-z][A-Za-z0-9_]*)\.)?([A-Za-z][A-Za-z0-9_]*)$`)
	printEmbedded   = regexp.MustCompile(`(?i)(?:\{!|\{\{|@)(ThisTenant\.Company|[A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)(?:\}\}|\})?`)
	printFormulaRef = regexp.MustCompile(`@([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*)`)
	printCSSColorRe = regexp.MustCompile(`(?i)^(?:#[0-9a-f]{3,8}|transparent|[a-z]{3,20})$`)
	printHex6       = regexp.MustCompile(`(?i)^#([0-9a-f]{6})$`)
)

type printComponent struct {
	id         string
	kind       string
	label      string
	visible    bool
	position   map[string]any
	properties map[string]any
}

type printPage struct {
	apiName      string
	targetObject string
	layoutMode   string
	canvasWidth  float64
	canvasHeight float64
	canvasFill   string
	components   []printComponent
}

// documentService renders PDFs server-side (CREATEPDF after WAIT /
// background). Immediate CREATEPDF stays a browser device step.
type documentService struct {
	core *engineCore
}

func (service *documentService) CreatePDF(ctx context.Context, session Session, template string, recordID string) (string, error) {
	core := service.core
	// Main requires a UUID record id; memory-mode ids are not UUIDs,
	// so memory accepts any short id (documented divergence).
	if !printIdentifier.MatchString(template) ||
		(core.postgres() && !printUUID.MatchString(recordID)) ||
		(!core.postgres() && (recordID == "" || len(recordID) > 80)) {
		return "", &Error{Code: CodeValidation, Message: "Invalid Print Template or record ID"}
	}
	page, err := core.printTemplatePage(session, template)
	if err != nil {
		return "", err
	}
	record, err := core.services.Records.Get(ctx, session, page.targetObject, recordID)
	if err != nil {
		return "", err
	}
	company := core.companyValues(ctx, session)
	elements, pages, err := core.buildPrintElements(ctx, session, page, record, recordID, company)
	if err != nil {
		return "", err
	}
	binary := vectorPDF(page, elements, pages)
	if len(binary) > 5*1024*1024 {
		return "", &Error{Code: CodeValidation, Message: "Generated PDF exceeds file size limit"}
	}
	return core.storeMediaPDF(ctx, session, template+"-"+recordID+".pdf", binary)
}

// printTemplatePage finds the published Print Template page in the
// session tenant's packages, preferring the session app.
func (core *engineCore) printTemplatePage(session Session, template string) (*printPage, error) {
	var fallback *printPage
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != session.tenantID {
			continue
		}
		for index := range pkg.ui.Pages {
			raw := pkg.ui.Pages[index]
			if raw.APIName != template {
				continue
			}
			page, err := parsePrintPage(raw)
			if err != nil {
				continue
			}
			if session.appAPI != "" && pkg.app.AppAPI == session.appAPI {
				return page, nil
			}
			if fallback == nil {
				fallback = page
			}
		}
	}
	if fallback != nil {
		return fallback, nil
	}
	return nil, &Error{Code: CodeNotFound, Message: "Published Print Template unavailable"}
}

func parsePrintPage(raw uiPage) (*printPage, error) {
	var decoded struct {
		PageType string `json:"pageType"`
		Layout   struct {
			Mode         string  `json:"mode"`
			CanvasWidth  float64 `json:"canvasWidth"`
			CanvasHeight float64 `json:"canvasHeight"`
			CanvasFill   string  `json:"canvasFillColor"`
		} `json:"layout"`
		Meta struct {
			PageType     string  `json:"pageType"`
			TargetObject string  `json:"targetObject"`
			LayoutMode   string  `json:"layoutMode"`
			CanvasWidth  float64 `json:"canvasWidth"`
			CanvasHeight float64 `json:"canvasHeight"`
			CanvasFill   string  `json:"canvasFillColor"`
			Status       string  `json:"status"`
		} `json:"meta"`
		Components []map[string]any `json:"components"`
	}
	if err := json.Unmarshal(raw.raw, &decoded); err != nil {
		return nil, err
	}
	pageType := decoded.PageType
	if pageType == "" {
		pageType = decoded.Meta.PageType
	}
	status := decoded.Meta.Status
	if pageType != "Print Template" || (status != "" && status != "Active") ||
		!printIdentifier.MatchString(decoded.Meta.TargetObject) {
		return nil, fmt.Errorf("not an active print template")
	}
	page := &printPage{
		apiName: raw.APIName, targetObject: decoded.Meta.TargetObject,
		layoutMode:   firstNonEmpty(decoded.Meta.LayoutMode, decoded.Layout.Mode),
		canvasWidth:  firstPositive(decoded.Meta.CanvasWidth, decoded.Layout.CanvasWidth),
		canvasHeight: firstPositive(decoded.Meta.CanvasHeight, decoded.Layout.CanvasHeight),
		canvasFill:   firstNonEmpty(decoded.Meta.CanvasFill, decoded.Layout.CanvasFill),
	}
	var flatten func(components []map[string]any)
	flatten = func(components []map[string]any) {
		for _, component := range components {
			page.components = append(page.components, printComponent{
				id:         printText(component["id"]),
				kind:       printText(component["type"]),
				label:      printText(component["label"]),
				visible:    printVisible(component["visible"]),
				position:   printObject(component["position"]),
				properties: printObject(component["properties"]),
			})
			if children, ok := component["children"].([]any); ok {
				nested := make([]map[string]any, 0, len(children))
				for _, child := range children {
					if childMap, ok := child.(map[string]any); ok {
						nested = append(nested, childMap)
					}
				}
				flatten(nested)
			}
		}
	}
	flatten(decoded.Components)
	return page, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func firstPositive(values ...float64) float64 {
	for _, value := range values {
		if value > 0 {
			return value
		}
	}
	return 0
}

func printText(value any) string {
	text, _ := value.(string)
	return text
}

func printObject(value any) map[string]any {
	object, _ := value.(map[string]any)
	if object == nil {
		return map[string]any{}
	}
	return object
}

// printVisible: package visible is bool or "True"/"False" text;
// missing means visible, as in main's component default.
func printVisible(value any) bool {
	switch typed := value.(type) {
	case bool:
		return typed
	case string:
		return !strings.EqualFold(typed, "false")
	case nil:
		return true
	default:
		return true
	}
}

// printProperty unwraps converter binding objects
// {kind:"binding",source:"=@Product.Name"} to their source text;
// literal wrappers unwrap to their value.
func printProperty(value any) any {
	object, ok := value.(map[string]any)
	if !ok {
		return value
	}
	if source, ok := object["source"].(string); ok {
		return source
	}
	if literal, ok := object["value"]; ok && object["kind"] == "literal" {
		return literal
	}
	return value
}

func printRecordValue(value any) string {
	if value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return typed
	case bool:
		if typed {
			return "true"
		}
		return "false"
	case float64:
		return formatNumber(typed)
	default:
		encoded, err := json.Marshal(typed)
		if err != nil {
			return fmt.Sprint(typed)
		}
		return string(encoded)
	}
}

// resolvePrintValue copies main resolvePrintValue: @Field /
// @Object.Field bindings, literal captions with embedded
// {!Object.Field} / {{Object.Field}} / @Object.Field /
// @ThisTenant.Company.Field, and =formula / IF( / TEXT( formulas.
func (core *engineCore) resolvePrintValue(ctx context.Context, session Session, value any, record Record, objectAPI string, company map[string]Value) (string, error) {
	value = printProperty(value)
	text, isText := value.(string)
	if !isText {
		return printRecordValue(value), nil
	}
	source := strings.TrimSpace(text)
	if source == "" {
		return "", nil
	}
	if match := printFieldRef.FindStringSubmatch(source); match != nil {
		if match[1] != "" && match[1] != objectAPI {
			return "", &Error{Code: CodeValidation, Message: "Print binding references another object"}
		}
		fieldValue, ok := record[match[2]]
		if !ok {
			return "", &Error{Code: CodeValidation, Message: "Print field is unavailable: " + match[2]}
		}
		return printRecordValue(fieldValue), nil
	}
	if !strings.HasPrefix(source, "=") && !strings.HasPrefix(source, "IF(") &&
		!strings.HasPrefix(source, "TEXT(") {
		var resolveErr error
		resolved := printEmbedded.ReplaceAllStringFunc(text, func(match string) string {
			if resolveErr != nil {
				return match
			}
			parts := printEmbedded.FindStringSubmatch(match)
			if strings.EqualFold(parts[1], "ThisTenant.Company") {
				companyValue, err := printCompanyValue(company, parts[2])
				if err != nil {
					resolveErr = err
					return match
				}
				return printRecordValue(companyValue)
			}
			if parts[1] != objectAPI {
				return match
			}
			fieldValue, ok := record[parts[2]]
			if !ok {
				resolveErr = &Error{Code: CodeValidation, Message: "Print field is unavailable: " + parts[2]}
				return match
			}
			return printRecordValue(fieldValue)
		})
		return resolved, resolveErr
	}
	expression := strings.TrimPrefix(source, "=")
	result, err := core.evalPrintFormula(ctx, session, expression, record, objectAPI, company)
	if err != nil {
		return "", err
	}
	return printRecordValue(result), nil
}

func printCompanyValue(company map[string]Value, field string) (Value, error) {
	value, ok := company[strings.ToLower(field)]
	if !ok {
		return nil, &Error{Code: CodeValidation,
			Message: "Unknown tenant value @ThisTenant.Company." + field}
	}
	return value, nil
}

// evalPrintFormula rewrites @Object.Field / @Field /
// @ThisTenant.Company.Field references onto the engine formula
// evaluator's $Record scope, enforcing main's object checks.
func (core *engineCore) evalPrintFormula(ctx context.Context, session Session, expression string, record Record, objectAPI string, company map[string]Value) (Value, error) {
	companyValues := map[string]Value{}
	var rewriteErr error
	rewritten := printFormulaRef.ReplaceAllStringFunc(expression, func(match string) string {
		if rewriteErr != nil {
			return match
		}
		path := strings.Split(strings.TrimPrefix(match, "@"), ".")
		if len(path) == 3 && strings.EqualFold(path[0], "ThisTenant") &&
			strings.EqualFold(path[1], "Company") {
			value, err := printCompanyValue(company, path[2])
			if err != nil {
				rewriteErr = err
				return match
			}
			key := "__company_" + strings.ToLower(path[2])
			companyValues[key] = value
			return "$Record." + key
		}
		if len(path) == 2 {
			if path[0] != objectAPI {
				rewriteErr = &Error{Code: CodeValidation,
					Message: "Print formula references another object"}
				return match
			}
			return "$Record." + path[1]
		}
		if len(path) == 1 {
			return "$Record." + path[0]
		}
		rewriteErr = &Error{Code: CodeValidation,
			Message: "Print formula references another object"}
		return match
	})
	if rewriteErr != nil {
		return nil, rewriteErr
	}
	node, err := parseFormula(rewritten)
	if err != nil {
		return nil, &Error{Code: CodeValidation, Message: err.Error()}
	}
	state := newActionState(core, session, nil, ActionInputs{})
	state.recordContext = &recordEvalContext{
		values: record,
		resolve: func(_ context.Context, path []string) (Value, error) {
			if len(path) == 0 {
				return nil, nil
			}
			if value, ok := companyValues[path[0]]; ok {
				return value, nil
			}
			if len(path) > 1 {
				// Relationship hop: main print formulas only allow
				// Object.Field; a deeper path is another object.
				if path[0] != objectAPI {
					return nil, &Error{Code: CodeValidation,
						Message: "Print formula references another object"}
				}
				path = path[1:]
			}
			value, ok := record[path[0]]
			if !ok {
				return nil, &Error{Code: CodeValidation,
					Message: "Print field is unavailable: " + path[0]}
			}
			return walkPath(value, path[1:]), nil
		},
	}
	return state.eval(ctx, node)
}

type printElement struct {
	text        string
	x, y        float64
	width       float64
	height      float64
	fontSize    float64
	padding     float64
	color       string
	background  string
	border      string
	borderWidth float64
	weight      string
	align       string
	image       *printImage
}

type printImage struct {
	contentType string
	content     []byte
}

func printFinite(value any, fallback, min, max float64) float64 {
	number, ok := printProperty(value).(float64)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
		return fallback
	}
	return math.Max(min, math.Min(max, number))
}

func printCSSColor(value any, fallback string) string {
	text, ok := printProperty(value).(string)
	if ok && printCSSColorRe.MatchString(text) {
		return text
	}
	return fallback
}

func printCSSText(value any, fallback string, options []string) string {
	text := printRecordValue(printProperty(value))
	for _, option := range options {
		if text == option {
			return text
		}
	}
	return fallback
}

func (core *engineCore) buildPrintElements(ctx context.Context, session Session, page *printPage, record Record, recordID string, company map[string]Value) ([]printElement, int, error) {
	if page.canvasWidth < 100 || page.canvasWidth > 10000 ||
		page.canvasHeight < 100 || page.canvasHeight > 10000 {
		return nil, 0, &Error{Code: CodeValidation, Message: "Invalid published Print Template size"}
	}
	if len(page.components) > 400 {
		return nil, 0, &Error{Code: CodeValidation, Message: "Invalid published Print Template"}
	}
	var elements []printElement
	maxBottom := page.canvasHeight
	for index, component := range page.components {
		if !component.visible {
			continue
		}
		properties := component.properties
		style := map[string]any{}
		for _, source := range []map[string]any{
			printObject(properties["visualStyle"]),
			printObject(properties["layoutStyle"]), properties,
		} {
			for key, value := range source {
				style[key] = value
			}
		}
		position := component.position
		x := printFinite(position["x"], 20, 0, 10000)
		y := printFinite(position["y"], 20+float64(index)*58, 0, 10000)
		width := printFinite(position["width"], page.canvasWidth-40, 20, 10000)
		height := printFinite(position["height"], 48, 20, 10000)
		element := printElement{
			fontSize:    printFinite(firstPresent(style, "fontSize", "textSize"), 14, 6, 96),
			padding:     printFinite(style["padding"], 8, 0, 120),
			color:       printCSSColor(firstPresent(style, "color", "textColor", "fontColor"), "#202124"),
			background:  printCSSColor(firstPresent(style, "backgroundColor", "bodyBackgroundColor"), "transparent"),
			border:      printCSSColor(style["borderColor"], "#dddddd"),
			borderWidth: printFinite(style["borderWidth"], 0, 0, 20),
			weight: printCSSText(style["fontWeight"], "400",
				[]string{"100", "200", "300", "400", "500", "600", "700", "800", "900"}),
			align: printCSSText(firstPresent(style, "textAlign", "labelAlignment"), "left",
				[]string{"left", "center", "right", "justify"}),
		}
		textSource := firstPresent(properties,
			"textSource", "content", "value", "labelText", "title", "defaultValue")
		if textSource == nil {
			textSource = component.label
		}
		value, err := core.resolvePrintValue(ctx, session, textSource, record, page.targetObject, company)
		if err != nil {
			return nil, 0, err
		}
		kind := strings.ToLower(component.kind)
		imageSource := firstPresent(properties, "imageSource", "src")
		image := ""
		if imageSource != nil {
			image, err = core.resolvePrintValue(ctx, session, imageSource, record, page.targetObject, company)
			if err != nil {
				return nil, 0, err
			}
		}
		element.text = value
		var rowCount int
		if (strings.Contains(kind, "image") || strings.Contains(kind, "logo") ||
			strings.Contains(kind, "avatar")) && image != "" {
			match := printAssetRef.FindStringSubmatch(image)
			if match == nil {
				return nil, 0, &Error{Code: CodeValidation,
					Message: "Print images must use permitted tenant media assets"}
			}
			asset, err := core.readMediaAsset(ctx, session, match[1])
			if err != nil {
				return nil, 0, err
			}
			if asset.contentType != "image/png" && asset.contentType != "image/jpeg" &&
				asset.contentType != "image/webp" {
				return nil, 0, &Error{Code: CodeValidation,
					Message: "Unsupported Print Template image type"}
			}
			element.image = asset
			element.text = ""
		}
		if strings.Contains(kind, "table") || strings.Contains(kind, "related_list") ||
			strings.Contains(kind, "relatedlist") {
			rows, err := core.printTableRows(ctx, session, page, component, record, recordID)
			if err != nil {
				return nil, 0, err
			}
			if len(rows) > 5000 {
				return nil, 0, &Error{Code: CodeValidation,
					Message: "Print table exceeds 5000 records"}
			}
			rowCount = len(rows)
			element.text = printTableText(properties, rows, record)
		}
		if page.layoutMode == "free-canvas" {
			element.x, element.y, element.width = x, y, width
		} else {
			element.x = 20
			element.y = 20 + float64(index)*height
			element.width = math.Max(100, page.canvasWidth-40)
		}
		element.height = height
		if rowCount > 0 {
			element.height = math.Max(height, 28*float64(rowCount+1))
		}
		maxBottom = math.Max(maxBottom, element.y+element.height)
		elements = append(elements, element)
	}
	pages := int(math.Ceil(maxBottom / page.canvasHeight))
	if pages > 100 {
		return nil, 0, &Error{Code: CodeValidation, Message: "Print Template exceeds 100 pages"}
	}
	if pages < 1 {
		pages = 1
	}
	return elements, pages, nil
}

func firstPresent(object map[string]any, keys ...string) any {
	for _, key := range keys {
		if value, ok := object[key]; ok && value != nil {
			return value
		}
	}
	return nil
}

func (core *engineCore) printTableRows(ctx context.Context, session Session, page *printPage, component printComponent, record Record, recordID string) ([]Record, error) {
	properties := component.properties
	collection := printObject(properties["dataCollection"])
	source := printText(printProperty(collection["objectApiName"]))
	if source == "" {
		source = printText(printProperty(properties["objectApiName"]))
	}
	if source == "" {
		source = page.targetObject
	}
	if !printIdentifier.MatchString(source) {
		return nil, &Error{Code: CodeValidation, Message: "Invalid Print Table source"}
	}
	if source == page.targetObject {
		return []Record{record}, nil
	}
	relation := printText(printProperty(properties["relatedFieldApiName"]))
	if !printIdentifier.MatchString(relation) {
		return nil, &Error{Code: CodeValidation,
			Message: "Print Table requires a scoped parent-record relationship"}
	}
	var rows []Record
	for offset := 0; offset < 5000; offset += 100 {
		result, err := core.services.Data.Query(ctx, session, Query{
			Object: source, AllFields: true, Limit: 100, Offset: offset,
			Filter: &Filter{Field: relation, Operator: FilterEqual, Value: recordID},
		})
		if err != nil {
			return nil, err
		}
		rows = append(rows, result.Records...)
		if int64(len(rows)) >= result.Total {
			return rows, nil
		}
	}
	return nil, &Error{Code: CodeValidation, Message: "Print Table exceeds 5000 records"}
}

func printTableText(properties map[string]any, rows []Record, record Record) string {
	collection := printObject(properties["dataCollection"])
	columns, _ := collection["columns"].([]any)
	if len(columns) == 0 {
		columns, _ = properties["columns"].([]any)
	}
	var names []string
	for _, column := range columns {
		if name, ok := column.(string); ok && printIdentifier.MatchString(name) {
			names = append(names, name)
		}
	}
	if len(names) > 24 {
		names = names[:24]
	}
	if len(names) == 0 {
		source := record
		if len(rows) > 0 {
			source = rows[0]
		}
		for key := range source {
			if printIdentifier.MatchString(key) && key != "Id" &&
				key != "RecordTypeId" && key != "OwnerId" &&
				!strings.HasPrefix(key, "__") {
				names = append(names, key)
			}
		}
		sort.Strings(names)
		if len(names) > 24 {
			names = names[:24]
		}
	}
	lines := []string{strings.Join(names, "  |  ")}
	for _, row := range rows {
		cells := make([]string, len(names))
		for index, name := range names {
			cells[index] = printRecordValue(row[name])
		}
		lines = append(lines, strings.Join(cells, "  |  "))
	}
	return strings.Join(lines, "\n")
}

// companyValues copies loadCompanyValues: Company record fields
// (lower-case keys), tenant name, logo, receipt settings under both
// names, currency and VAT rate. Postgres reads SQL as main; memory
// reads the Company record from memory records.
func (core *engineCore) companyValues(ctx context.Context, session Session) map[string]Value {
	values := map[string]Value{}
	company := core.companyRecord(ctx, session)
	for key, value := range company {
		if !printIdentifier.MatchString(key) {
			continue
		}
		switch typed := value.(type) {
		case nil:
			values[strings.ToLower(key)] = ""
		case string:
			values[strings.ToLower(key)] = strings.TrimSpace(typed)
		case bool, float64:
			values[strings.ToLower(key)] = typed
		}
	}
	values["id"] = session.tenantID
	name := printText(values["name"])
	if name == "" {
		name = printText(values["legalname"])
	}
	var profile, money map[string]any
	if core.postgres() {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT setting_key, properties FROM md_tenant_settings
WHERE tenant_id = $1 AND setting_key IN ('company-profile','currencies')`,
			session.tenantID)
		if err == nil {
			for _, row := range rows {
				properties := printJSONMap(row["properties"])
				switch row["setting_key"] {
				case "company-profile":
					profile = properties
				case "currencies":
					money = properties
				}
			}
		}
		if name == "" {
			rows, err := core.querierFor(ctx).query(ctx,
				`SELECT name FROM md_tenants WHERE id = $1`, session.tenantID)
			if err == nil && len(rows) > 0 {
				name = printText(rows[0]["name"])
			}
		}
	}
	values["name"] = name
	values["logo"] = strings.TrimSpace(printText(profile["logoUrl"]))
	for _, setting := range receiptSettings {
		value, ok := company[setting.field]
		if !ok || value == nil {
			if setting.initial != nil {
				value = setting.initial
			} else {
				value = ""
			}
		}
		values[strings.ToLower(setting.field)] = value
		values[strings.ToLower(setting.key)] = value
	}
	if printText(values["receiptdisplayname"]) == "" {
		values["receiptdisplayname"] = name
	}
	currency := printText(money["corporateCurrency"])
	if !regexp.MustCompile(`^[A-Z]{3}$`).MatchString(currency) {
		currency = "GBP"
	}
	values["currency"] = currency
	if rate, ok := money["standardVatRate"].(float64); ok {
		values["vatrate"] = rate
	} else {
		values["vatrate"] = ""
	}
	return values
}

type receiptSetting struct {
	key, field string
	initial    Value
}

// receiptSettings mirrors main ReceiptSettings.ts (key, field,
// initial) for @ThisTenant.Company receipt values.
var receiptSettings = []receiptSetting{
	{"receiptDisplayName", "ReceiptDisplayName", nil},
	{"vatNumber", "VatNumber", nil},
	{"receiptMessage", "ReceiptMessage", nil},
	{"refundDays", "RefundDays", nil},
	{"showVatBreakdown", "ReceiptShowVat", true},
	{"askReceiptChoice", "ReceiptAskChoice", true},
	{"autoPrintReceipt", "ReceiptAutoPrint", true},
	{"showReceiptBarcode", "ReceiptShowBarcode", true},
	{"receiptQrUrl", "ReceiptQrLink", nil},
	{"receiptQrCaption", "ReceiptQrCaption", nil},
	{"showCustomerBalance", "ShowCustomerBalance", false},
	{"groupSameItems", "GroupSameItems", false},
	{"showItemOptions", "ShowItemOptions", true},
	{"tipLineEnabled", "ReceiptTipLine", false},
	{"tipLinePercents", "TipLinePercents", nil},
	{"receiptEmailConnection", "ReceiptEmailConnection", nil},
	{"cardSurchargeEnabled", "CardSurchargeOn", false},
	{"cardSurchargePercent", "CardSurchargePercent", nil},
	{"cashRoundingEnabled", "CashRoundingOn", false},
	{"cashRoundingStep", "CashRoundingStep", "0.05"},
	{"giftCardValidMonths", "GiftCardValidMonths", nil},
	{"serviceChargePercent", "ServiceChargePercent", nil},
	{"serviceChargeFromCovers", "ServiceChargeFromCovers", nil},
}

func printJSONMap(value any) map[string]any {
	switch typed := value.(type) {
	case map[string]any:
		return typed
	case []byte:
		var decoded map[string]any
		_ = json.Unmarshal(typed, &decoded)
		return decoded
	case string:
		var decoded map[string]any
		_ = json.Unmarshal([]byte(typed), &decoded)
		return decoded
	default:
		return nil
	}
}

// companyRecord is main's system read of the tenant's one Company
// record (every signed-in user may read company details).
func (core *engineCore) companyRecord(ctx context.Context, session Session) Record {
	if !core.postgres() {
		if core.memory == nil {
			return nil
		}
		records := core.memory.allRecords(session.tenantID)[session.tenantID+"/Company"]
		if len(records) == 0 {
			return nil
		}
		return records[0]
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT id FROM md_records WHERE tenant_id = $1 AND object_api = 'Company'
  AND is_deleted = false ORDER BY created_at, id LIMIT 1`, session.tenantID)
	if err != nil || len(rows) == 0 {
		return nil
	}
	id := printText(rows[0]["id"])
	native, err := core.nativeMetadata(ctx, session.tenantID, "Company")
	if err != nil || native == nil || !nativeTablePattern.MatchString(native.tableName) {
		return Record{"Id": id}
	}
	var names []string
	for name := range native.fields {
		if printIdentifier.MatchString(name) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	out := Record{"Id": id}
	if len(names) == 0 {
		return out
	}
	selects := make([]string, len(names))
	for index, name := range names {
		meta := native.fields[name]
		if meta.columnName != "" && nativeColumnPattern.MatchString(meta.columnName) {
			selects[index] = fmt.Sprintf(`nr.%q AS "c%d"`, meta.columnName, index)
		} else {
			selects[index] = fmt.Sprintf(`nr.extras->'%s' AS "c%d"`, name, index)
		}
	}
	rows, err = core.querierFor(ctx).query(ctx,
		`SELECT `+strings.Join(selects, ", ")+
			` FROM `+native.tableName+` nr WHERE nr.tenant_id = $1 AND nr.id = $2`,
		session.tenantID, id)
	if err != nil || len(rows) == 0 {
		return out
	}
	for index, name := range names {
		value := rows[0][fmt.Sprintf("c%d", index)]
		if text, ok := value.(string); ok &&
			(native.fields[name].dataType == "number" ||
				native.fields[name].dataType == "currency" ||
				native.fields[name].dataType == "percent") {
			if number, err := strconv.ParseFloat(text, 64); err == nil {
				value = number
			}
		}
		out[name] = value
	}
	return out
}

// readMediaAsset copies TenantMediaService.read: Files read,
// tenant scope, sha256 integrity.
func (core *engineCore) readMediaAsset(ctx context.Context, session Session, id string) (*printImage, error) {
	if err := core.services.Permissions.Require(ctx, session, "Files", PermissionRead); err != nil {
		return nil, err
	}
	if !printUUID.MatchString(id) {
		return nil, &Error{Code: CodeValidation, Message: "Invalid media asset ID"}
	}
	if !core.postgres() {
		if core.memory != nil {
			core.memory.mu.Lock()
			asset := core.memory.mediaAssets[session.tenantID+"/"+id]
			core.memory.mu.Unlock()
			if asset != nil {
				return asset, nil
			}
		}
		return nil, &Error{Code: CodeNotFound, Message: "Media asset not found"}
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT name, content_type, byte_size, checksum, content
FROM md_tenant_media_assets WHERE tenant_id = $1 AND id = $2`,
		session.tenantID, id)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &Error{Code: CodeNotFound, Message: "Media asset not found"}
	}
	content, _ := rows[0]["content"].([]byte)
	checksum := printText(rows[0]["checksum"])
	sum := sha256.Sum256(content)
	if int64(len(content)) != printInt64(rows[0]["byte_size"]) ||
		hex.EncodeToString(sum[:]) != checksum {
		return nil, &Error{Code: CodeValidation, Message: "Media asset integrity check failed"}
	}
	return &printImage{contentType: printText(rows[0]["content_type"]), content: content}, nil
}

func printInt64(value any) int64 {
	switch typed := value.(type) {
	case int64:
		return typed
	case int32:
		return int64(typed)
	case float64:
		return int64(typed)
	default:
		return -1
	}
}

// storeMediaPDF copies TenantMediaService.upload for the rendered
// PDF: Files create, 512MiB tenant quota under advisory lock,
// sha256, returns "asset:<uuid>".
func (core *engineCore) storeMediaPDF(ctx context.Context, session Session, name string, content []byte) (string, error) {
	return core.storeMediaAs(ctx, session, "", name, "application/pdf", content)
}

// storeMediaAs keeps a PDF or a picture under a given id (a till's own), or a
// new one. The same id again changes nothing.
func (core *engineCore) storeMediaAs(ctx context.Context, session Session, id, name, contentType string, content []byte) (string, error) {
	if err := core.services.Permissions.Require(ctx, session, "Files", PermissionCreate); err != nil {
		return "", err
	}
	name = strings.Map(func(char rune) rune {
		if char == '\\' || char == '/' || char < 0x20 || char == 0x7f {
			return '_'
		}
		return char
	}, name)
	name = strings.TrimSpace(name)
	if len(name) > 255 {
		name = name[:255]
	}
	if name == "" {
		return "", &Error{Code: CodeValidation, Message: "Invalid media asset name"}
	}
	if contentType != "application/pdf" {
		if err := checkPicture(contentType, content); err != nil {
			return "", err
		}
	} else if len(content) < 12 || len(content) > 5*1024*1024 ||
		!bytes.HasPrefix(content, []byte("%PDF-")) ||
		!bytes.Contains(content[max(0, len(content)-2048):], []byte("%%EOF")) {
		return "", &Error{Code: CodeValidation, Message: "Invalid PDF document content"}
	}
	sum := sha256.Sum256(content)
	checksum := hex.EncodeToString(sum[:])
	if !core.postgres() {
		if core.memory == nil {
			return "", &Error{Code: CodeUnavailable, Message: "Media storage is not available"}
		}
		core.memory.mu.Lock()
		defer core.memory.mu.Unlock()
		if core.memory.mediaAssets == nil {
			core.memory.mediaAssets = map[string]*printImage{}
		}
		core.memory.sequence++
		id := fmt.Sprintf("00000000-0000-4000-8000-%012d", core.memory.sequence)
		core.memory.mediaAssets[session.tenantID+"/"+id] =
			&printImage{contentType: contentType, content: content}
		return "asset:" + id, nil
	}
	var fileID string
	err := core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		querier := txCore.querierFor(ctx)
		if _, err := querier.exec(ctx,
			`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
			"tenant-media:"+session.tenantID); err != nil {
			return err
		}
		rows, err := querier.query(ctx, `
SELECT COALESCE(sum(byte_size), 0)::text AS used_bytes
FROM md_tenant_media_assets WHERE tenant_id = $1`, session.tenantID)
		if err != nil {
			return err
		}
		used, _ := strconv.ParseInt(printText(rows[0]["used_bytes"]), 10, 64)
		if used+int64(len(content)) > 512*1024*1024 {
			return &Error{Code: CodeValidation, Message: "File storage quota exceeded"}
		}
		rows, err = querier.query(ctx, `
INSERT INTO md_tenant_media_assets
  (id, tenant_id, name, content_type, byte_size, checksum, content, created_by)
VALUES (COALESCE(NULLIF($7, '')::uuid, gen_random_uuid()), $1, $2, $8, $3, $4, $5, $6)
ON CONFLICT DO NOTHING RETURNING id`,
			session.tenantID, name, len(content), checksum, content, session.userID, id, contentType)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			fileID = printText(rows[0]["id"])
		} else if id != "" {
			fileID = id // already here
		}
		if core.till != nil && fileID != "" {
			return core.till.keepNews(ctx, querier, tillNews{Kind: "file", User: session.userID, ID: fileID, Name: name, ContentType: contentType})
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if fileID == "" {
		return "", &Error{Code: CodeUnavailable, Message: "Unable to save media asset"}
	}
	return "asset:" + fileID, nil
}

// vectorPDF ports main vectorPdf: PDF 1.4, Helvetica/Helvetica-Bold,
// page background, element fills/borders/images, wrapped text.
func vectorPDF(page *printPage, elements []printElement, pages int) []byte {
	objects := [][]byte{{}}
	add := func(body []byte) int {
		objects = append(objects, body)
		return len(objects) - 1
	}
	catalog := add(nil)
	pagesID := add(nil)
	font := add([]byte("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"))
	bold := add([]byte("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"))
	const scale = 0.75
	width := page.canvasWidth * scale
	height := page.canvasHeight * scale
	fill := page.canvasFill
	if !printHex6.MatchString(fill) {
		fill = "#ffffff"
	}
	var kids []int
	for pageIndex := 0; pageIndex < pages; pageIndex++ {
		var commands []string
		var imageResources []string
		commands = append(commands, fmt.Sprintf("%s rg 0 0 %.2f %.2f re f",
			printRGB(fill), width, height))
		for _, element := range elements {
			if element.y >= page.canvasHeight*float64(pageIndex+1) ||
				element.y+element.height <= page.canvasHeight*float64(pageIndex) {
				continue
			}
			x := element.x * scale
			y := (page.canvasHeight*float64(pageIndex+1) - element.y - element.height) * scale
			elementWidth := element.width * scale
			elementHeight := element.height * scale
			if printHex6.MatchString(element.background) {
				commands = append(commands, fmt.Sprintf("%s rg %.2f %.2f %.2f %.2f re f",
					printRGB(element.background), x, y, elementWidth, elementHeight))
			}
			if element.borderWidth > 0 {
				commands = append(commands, fmt.Sprintf("%s RG %.2f w %.2f %.2f %.2f %.2f re S",
					printRGB(element.border), element.borderWidth*scale,
					x, y, elementWidth, elementHeight))
			}
			if element.image != nil {
				prepared, err := preparePDFImage(element.image)
				if err != nil {
					continue
				}
				var imageObject bytes.Buffer
				fmt.Fprintf(&imageObject,
					"<< /Type /XObject /Subtype /Image /Width %d /Height %d "+
						"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /%s "+
						"/Length %d >>\nstream\n",
					prepared.width, prepared.height, prepared.filter, len(prepared.bytes))
				imageObject.Write(prepared.bytes)
				imageObject.WriteString("\nendstream")
				imageID := add(imageObject.Bytes())
				imageName := fmt.Sprintf("Im%d", len(imageResources))
				imageResources = append(imageResources,
					fmt.Sprintf("/%s %d 0 R", imageName, imageID))
				ratio := math.Min(element.width/float64(prepared.width),
					element.height/float64(prepared.height))
				drawWidth := float64(prepared.width) * ratio * scale
				drawHeight := float64(prepared.height) * ratio * scale
				drawX := element.x*scale + (element.width*scale-drawWidth)/2
				drawY := (page.canvasHeight*float64(pageIndex+1)-element.y)*scale -
					(element.height*scale+drawHeight)/2
				commands = append(commands, fmt.Sprintf(
					"q %.2f 0 0 %.2f %.2f %.2f cm /%s Do Q",
					drawWidth, drawHeight, drawX, drawY, imageName))
				continue
			}
			fontSize := math.Min(72, math.Max(5, element.fontSize*scale))
			maxChars := int(math.Max(1, math.Floor(
				(element.width-2*element.padding)*scale/(fontSize*0.53))))
			lineHeight := fontSize * 1.25
			line := 0
			for _, paragraph := range strings.Split(strings.ReplaceAll(element.text, "\r\n", "\n"), "\n") {
				row := ""
				flush := func(text string) {
					if text == "" {
						return
					}
					textY := (page.canvasHeight*float64(pageIndex+1)-element.y-element.padding)*scale -
						fontSize - float64(line)*lineHeight
					line++
					if textY < 0 || textY > page.canvasHeight*scale {
						return
					}
					measured := float64(len([]rune(text))) * fontSize * 0.52
					available := math.Max(0, (element.width-2*element.padding)*scale-measured)
					shift := 0.0
					if element.align == "center" {
						shift = available / 2
					} else if element.align == "right" {
						shift = available
					}
					textX := element.x*scale + element.padding*scale + shift
					selected := "F1"
					if weight, err := strconv.Atoi(element.weight); err == nil && weight >= 600 {
						selected = "F2"
					}
					commands = append(commands, fmt.Sprintf(
						"BT %s rg /%s %.2f Tf %.2f %.2f Td %s Tj ET",
						printRGB(element.color), selected, fontSize,
						textX, textY, pdfLiteral(text)))
				}
				for _, word := range strings.Fields(paragraph) {
					if len([]rune(strings.TrimSpace(row+" "+word))) > maxChars && row != "" {
						flush(row)
						row = ""
					}
					if len([]rune(word)) > maxChars {
						runes := []rune(word)
						for start := 0; start < len(runes); start += maxChars {
							end := min(start+maxChars, len(runes))
							flush(string(runes[start:end]))
						}
					} else {
						row = strings.TrimSpace(row + " " + word)
					}
				}
				flush(row)
				line++
			}
		}
		stream := strings.Join(commands, "\n") + "\n"
		content := add([]byte(fmt.Sprintf("<< /Length %d >>\nstream\n%s endstream",
			len(stream), stream)))
		resources := fmt.Sprintf("/Font << /F1 %d 0 R /F2 %d 0 R >>", font, bold)
		if len(imageResources) > 0 {
			resources += " /XObject << " + strings.Join(imageResources, " ") + " >>"
		}
		pageID := add([]byte(fmt.Sprintf(
			"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] "+
				"/Resources << %s >> /Contents %d 0 R >>",
			pagesID, width, height, resources, content)))
		kids = append(kids, pageID)
	}
	kidRefs := make([]string, len(kids))
	for index, kid := range kids {
		kidRefs[index] = fmt.Sprintf("%d 0 R", kid)
	}
	objects[catalog] = []byte(fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pagesID))
	objects[pagesID] = []byte(fmt.Sprintf("<< /Type /Pages /Count %d /Kids [%s] >>",
		len(kids), strings.Join(kidRefs, " ")))
	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	offsets := []int{0}
	for index := 1; index < len(objects); index++ {
		offsets = append(offsets, out.Len())
		fmt.Fprintf(&out, "%d 0 obj\n", index)
		out.Write(objects[index])
		out.WriteString("\nendobj\n")
	}
	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", len(objects))
	for _, offset := range offsets[1:] {
		fmt.Fprintf(&out, "%010d 00000 n \n", offset)
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n",
		len(objects), catalog, xref)
	return out.Bytes()
}

func pdfLiteral(text string) string {
	var builder strings.Builder
	builder.WriteByte('(')
	for _, char := range text {
		if char > 255 {
			char = '?'
		}
		if char == '\\' || char == '(' || char == ')' {
			builder.WriteByte('\\')
		}
		if char == '\r' || char == '\n' {
			char = ' '
		}
		builder.WriteRune(char)
	}
	builder.WriteByte(')')
	return builder.String()
}

func printRGB(value string) string {
	match := printHex6.FindStringSubmatch(value)
	if match == nil {
		return "0 0 0"
	}
	parts := make([]string, 3)
	for index := 0; index < 3; index++ {
		component, _ := strconv.ParseInt(match[1][index*2:index*2+2], 16, 32)
		parts[index] = fmt.Sprintf("%.3f", float64(component)/255)
	}
	return strings.Join(parts, " ")
}

type preparedImage struct {
	width, height int
	bytes         []byte
	filter        string
}

// preparePDFImage: JPEG embeds as DCTDecode; PNG decodes (stdlib,
// incl. interlaced/palette/alpha composited on white, as main) to
// FlateDecode RGB. WebP is accepted as a template image type by
// main but its vector fallback rejects it; same here.
func preparePDFImage(asset *printImage) (*preparedImage, error) {
	data := asset.content
	if len(data) > 5*1024*1024 || len(data) < 8 {
		return nil, fmt.Errorf("Invalid Print Template image")
	}
	if asset.contentType == "image/jpeg" {
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || format != "jpeg" || config.Width <= 0 || config.Height <= 0 ||
			config.Width*config.Height > 10000000 {
			return nil, fmt.Errorf("Unsupported JPEG dimensions")
		}
		return &preparedImage{config.Width, config.Height, data, "DCTDecode"}, nil
	}
	if asset.contentType != "image/png" {
		return nil, fmt.Errorf("Vector backend requires PNG or JPEG image")
	}
	decoded, format, err := image.Decode(bytes.NewReader(data))
	if err != nil || format != "png" {
		return nil, fmt.Errorf("Invalid PNG attachment")
	}
	bounds := decoded.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width <= 0 || height <= 0 || width*height > 10000000 {
		return nil, fmt.Errorf("Unsupported PNG format")
	}
	rgb := make([]byte, 0, width*height*3)
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			red, green, blue, alpha := decoded.At(x, y).RGBA()
			composite := func(component uint32) byte {
				value := float64(component>>8)*float64(alpha>>8)/255 +
					255*(255-float64(alpha>>8))/255
				return byte(math.Round(value))
			}
			rgb = append(rgb, composite(red), composite(green), composite(blue))
		}
	}
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	_, _ = writer.Write(rgb)
	_ = writer.Close()
	return &preparedImage{width, height, compressed.Bytes(), "FlateDecode"}, nil
}
