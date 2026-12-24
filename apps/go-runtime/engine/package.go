package engine

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
)

// This file is the tenant package loader (step 4). Packages live in
// the converter layout:
//
//	tenants/<tenantId>/apps/<appId>/versions/<version>/
//	  manifest.json  ui.json  functions.json  data.json
//	  permissions.json  assets/
//
// A republish writes a new version folder; Reload scans the tree and
// swaps the whole snapshot atomically, so in-flight requests finish
// on the version they started with and no other tenant restarts.

type manifest struct {
	TenantID         string   `json:"tenantId"`
	AppID            string   `json:"appId"`
	AppAPIName       string   `json:"appApiName"`
	AppName          string   `json:"appName"`
	Version          int64    `json:"version"`
	Status           string   `json:"status"`
	HomePageAPIName  string   `json:"homePageApiName"`
	Pages            []string `json:"pages"`
	PageVariants     []string `json:"pageVariants"`
	Packages         []string `json:"packages"`
	Assets           []asset  `json:"assets"`
	UnsupportedCount int      `json:"unsupportedCount"`
}

type asset struct {
	ID          string `json:"id"`
	Path        string `json:"path"`
	Name        string `json:"name"`
	ContentType string `json:"contentType"`
	Checksum    string `json:"checksum"`
	ByteSize    int64  `json:"byteSize"`
}

type uiPackage struct {
	TenantID        string          `json:"tenantId"`
	AppID           string          `json:"appId"`
	Version         int64           `json:"version"`
	HomePageAPIName string          `json:"homePageApiName"`
	App             json.RawMessage `json:"app"`
	Pages           []uiPage        `json:"pages"`
	Translations    []translation   `json:"translations"`
	raw             json.RawMessage
}

// translation is one tenant custom label (md_custom_labels).
type translation struct {
	APIName  string `json:"apiName"`
	Language string `json:"language"`
	Label    string `json:"label"`
	Value    string `json:"value"`
}

type uiPage struct {
	APIName    string          `json:"apiName"`
	Variant    *string         `json:"variant"`
	VariantKey string          `json:"variantKey"`
	Label      string          `json:"label"`
	PageType   string          `json:"pageType"`
	Components json.RawMessage `json:"components"`
	raw        json.RawMessage
}

func (page *uiPage) UnmarshalJSON(data []byte) error {
	type alias uiPage
	var decoded alias
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*page = uiPage(decoded)
	page.raw = append(page.raw[:0], data...)
	return nil
}

type functionsPackage struct {
	TenantID         string                     `json:"tenantId"`
	AppID            string                     `json:"appId"`
	Version          int64                      `json:"version"`
	Commands         map[string]int             `json:"commands"`
	Bindings         map[string]json.RawMessage `json:"bindings"`
	Flows            []packageFlow              `json:"flows"`
	ScheduledJobs    []scheduledJob             `json:"scheduledJobs"`
	NamedCredentials []namedCredentialRef       `json:"namedCredentials"`
	raw              json.RawMessage
	bindings         map[string]*binding
}

// namedCredentialRef is one credential the app references, by name
// only. Secrets are never packaged; the server resolves the name.
type namedCredentialRef struct {
	Name   string   `json:"name"`
	UsedBy []string `json:"usedBy"`
}

type dataPackage struct {
	TenantID     string            `json:"tenantId"`
	AppID        string            `json:"appId"`
	Version      int64             `json:"version"`
	Schema       packageSchema     `json:"schema"`
	Queries      []sharedQuery     `json:"queries"`
	QueryBind    []queryBinding    `json:"queryBindings"`
	Steps        []dataStep        `json:"steps"`
	Aggregates   []sharedAggregate `json:"aggregates"`
	AggregateBnd []queryBinding    `json:"aggregateBindings"`
	Tables       []sharedTable     `json:"tables"`
	Collections  []collection      `json:"collections"`
	VerifyPin    []verifyPinRef    `json:"verifyPin"`
	IndexHints   []indexHint       `json:"indexHints"`
	Preload      []preloadPlan     `json:"preload"`
	Blocked      []blockedItem     `json:"blocked"`

	queriesByID    map[string]*sharedQuery
	aggregatesByID map[string]*sharedAggregate
	preloadByPage  map[string]*preloadPlan
}

type packageSchema struct {
	Source  string                  `json:"source"`
	Objects map[string]schemaObject `json:"objects"`
}

type schemaObject struct {
	Fields   []string `json:"fields"`
	Verified bool     `json:"verified"`
	// FieldDefinitions and ValidationRules carry record-engine
	// metadata when the converter includes it (Agent 1 task 3).
	// Absent means memory mode applies no defaults, validation or
	// formula fields for the object.
	FieldDefinitions  []schemaFieldDefinition `json:"fieldDefinitions"`
	ValidationRules   []schemaValidationRule  `json:"validationRules"`
	TrackFieldHistory bool                    `json:"trackFieldHistory"`
	PreventDelete     bool                    `json:"preventDelete"`
}

// UnmarshalJSON accepts fields as plain names (current converter) or
// as definition objects, so either converter shape loads.
func (object *schemaObject) UnmarshalJSON(data []byte) error {
	var raw struct {
		Fields            []json.RawMessage      `json:"fields"`
		Verified          bool                   `json:"verified"`
		FieldDefinitions  json.RawMessage        `json:"fieldDefinitions"`
		ValidationRules   []schemaValidationRule `json:"validationRules"`
		TrackFieldHistory bool                   `json:"trackFieldHistory"`
		PreventDelete     bool                   `json:"preventDelete"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	object.Verified = raw.Verified
	definitions, err := decodeFieldDefinitions(raw.FieldDefinitions)
	if err != nil {
		return err
	}
	object.FieldDefinitions = definitions
	object.ValidationRules = raw.ValidationRules
	object.TrackFieldHistory = raw.TrackFieldHistory
	object.PreventDelete = raw.PreventDelete
	for _, entry := range raw.Fields {
		var name string
		if err := json.Unmarshal(entry, &name); err == nil {
			object.Fields = append(object.Fields, name)
			continue
		}
		var definition schemaFieldDefinition
		if err := json.Unmarshal(entry, &definition); err != nil {
			return err
		}
		if definition.APIName != "" {
			object.Fields = append(object.Fields, definition.APIName)
			object.FieldDefinitions = append(object.FieldDefinitions, definition)
		}
	}
	return nil
}

// decodeFieldDefinitions reads fieldDefinitions as the contract writes it,
// {<Field>: def} (the key is the field name), or as a list of defs.
func decodeFieldDefinitions(data json.RawMessage) ([]schemaFieldDefinition, error) {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" || trimmed == "null" {
		return nil, nil
	}
	if strings.HasPrefix(trimmed, "[") {
		var list []schemaFieldDefinition
		if err := json.Unmarshal(data, &list); err != nil {
			return nil, err
		}
		return list, nil
	}
	var byName map[string]schemaFieldDefinition
	if err := json.Unmarshal(data, &byName); err != nil {
		return nil, err
	}
	names := make([]string, 0, len(byName))
	for name := range byName {
		names = append(names, name)
	}
	sort.Strings(names)
	list := make([]schemaFieldDefinition, 0, len(names))
	for _, name := range names {
		definition := byName[name]
		if definition.APIName == "" {
			definition.APIName = name
		}
		list = append(list, definition)
	}
	return list, nil
}

// schemaFieldDefinition is one field's record-engine metadata as the
// converter may carry it. Several key spellings are accepted because
// the contract detail is still landing.
type schemaFieldDefinition struct {
	APIName            string
	Label              string
	DataType           string
	RelatedObject      string
	Required           bool
	DefaultValue       *string
	DefaultFormula     string
	FormulaExpression  string
	FormulaReturnType  string
	PicklistRestricted *bool
	PicklistValues     []string
	RelationshipType   string
	DeleteBehavior     string
	TrackHistory       bool
	RollupChildObject  string
	RollupRelationship string
	RollupOperation    string
	RollupSourceField  string
	RollupFilterLogic  string
	RollupFilters      []schemaRollupFilter
	AllowReparenting   bool
	MaxLength          *int
	Precision          *int
	Scale              *int
}

func (definition *schemaFieldDefinition) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	text := func(keys ...string) string {
		for _, key := range keys {
			if value, ok := raw[key]; ok {
				var decoded string
				if err := json.Unmarshal(value, &decoded); err == nil {
					return decoded
				}
			}
		}
		return ""
	}
	boolean := func(keys ...string) (bool, bool) {
		for _, key := range keys {
			if value, ok := raw[key]; ok {
				var decoded bool
				if err := json.Unmarshal(value, &decoded); err == nil {
					return decoded, true
				}
			}
		}
		return false, false
	}
	integer := func(keys ...string) *int {
		for _, key := range keys {
			if value, ok := raw[key]; ok {
				var decoded int
				if err := json.Unmarshal(value, &decoded); err == nil {
					return &decoded
				}
			}
		}
		return nil
	}
	definition.APIName = text("apiName", "name", "field", "api")
	definition.Label = text("label")
	definition.DataType = text("dataType", "type")
	definition.RelatedObject = text("relatedObject", "related_object")
	definition.Required, _ = boolean("required")
	if value, ok := raw["defaultValue"]; ok && string(value) != "null" {
		var decoded string
		if err := json.Unmarshal(value, &decoded); err == nil {
			definition.DefaultValue = &decoded
		} else {
			// A non-text literal default keeps its JSON spelling;
			// literal decoding handles numbers and booleans.
			decoded = string(value)
			definition.DefaultValue = &decoded
		}
	} else if value, ok := raw["default"]; ok && string(value) != "null" {
		var decoded string
		if err := json.Unmarshal(value, &decoded); err != nil {
			decoded = string(value)
		}
		definition.DefaultValue = &decoded
	}
	definition.DefaultFormula = text("defaultFormula", "formulaDefault", "defaultExpression")
	definition.FormulaExpression = text("formulaExpression", "formula")
	definition.FormulaReturnType = text("formulaReturnType", "returnType")
	if restricted, ok := boolean("picklistRestricted", "restricted"); ok {
		definition.PicklistRestricted = &restricted
	}
	if value, ok := raw["picklistValues"]; ok {
		definition.PicklistValues = picklistValueNames(value)
	} else if value, ok := raw["values"]; ok {
		definition.PicklistValues = picklistValueNames(value)
	}
	if len(definition.PicklistValues) == 0 {
		// Global value set: {apiName, values}.
		if value, ok := raw["globalValueSet"]; ok {
			var set struct {
				Values json.RawMessage `json:"values"`
			}
			if json.Unmarshal(value, &set) == nil {
				definition.PicklistValues = picklistValueNames(set.Values)
			}
		}
	}
	definition.RelationshipType = text("relationshipType")
	definition.DeleteBehavior = text("deleteBehavior", "delete_behavior")
	definition.TrackHistory, _ = boolean("trackHistory", "track_history")
	definition.RollupChildObject = text("rollupChildObject", "rollup_child_object")
	definition.RollupRelationship = text("rollupRelationshipField", "rollup_relationship_field")
	definition.RollupOperation = text("rollupOperation", "rollup_operation")
	definition.RollupSourceField = text("rollupSourceField", "rollup_source_field")
	definition.RollupFilterLogic = text("rollupFilterLogic", "rollup_filter_logic")
	if value, ok := raw["rollup"]; ok {
		var rollup struct {
			ChildObject       string `json:"childObject"`
			RelationshipField string `json:"relationshipField"`
			Operation         string `json:"operation"`
			SourceField       string `json:"sourceField"`
			FilterLogic       string `json:"filterLogic"`
		}
		if json.Unmarshal(value, &rollup) == nil {
			if definition.RollupChildObject == "" {
				definition.RollupChildObject = rollup.ChildObject
			}
			if definition.RollupRelationship == "" {
				definition.RollupRelationship = rollup.RelationshipField
			}
			if definition.RollupOperation == "" {
				definition.RollupOperation = rollup.Operation
			}
			if definition.RollupSourceField == "" {
				definition.RollupSourceField = rollup.SourceField
			}
			if definition.RollupFilterLogic == "" {
				definition.RollupFilterLogic = rollup.FilterLogic
			}
		}
	}
	if value, ok := raw["rollupFilters"]; ok {
		_ = json.Unmarshal(value, &definition.RollupFilters)
	}
	definition.AllowReparenting, _ = boolean("allowReparenting")
	definition.MaxLength = integer("maxLength", "length")
	definition.Precision = integer("precision")
	definition.Scale = integer("scale")
	return nil
}

// schemaRollupFilter is one rollup filter row as packaged.
type schemaRollupFilter struct {
	Field    string `json:"field"`
	Operator string `json:"operator"`
	Value    string `json:"value"`
}

func (filter *schemaRollupFilter) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	text := func(keys ...string) string {
		for _, key := range keys {
			if value, ok := raw[key]; ok {
				var decoded string
				if err := json.Unmarshal(value, &decoded); err == nil {
					return decoded
				}
				return string(value)
			}
		}
		return ""
	}
	filter.Field = text("field", "filterFieldApi", "filter_field_api", "fieldApi")
	filter.Operator = text("operator")
	filter.Value = text("value", "valueText", "value_text")
	return nil
}

type schemaValidationRule struct {
	APIName      string `json:"apiName"`
	Label        string `json:"label"`
	Expression   string `json:"expression"`
	ErrorMessage string `json:"errorMessage"`
	ErrorField   string `json:"errorFieldApi"`
	Active       *bool  `json:"active"`
	SortOrder    int    `json:"sortOrder"`
}

type sharedQuery struct {
	ID          string          `json:"id"`
	Key         string          `json:"key"`
	Bindings    []string        `json:"bindings"`
	Kind        string          `json:"kind"` // query | picklist
	Object      string          `json:"object"`
	Field       string          `json:"field"` // picklist only
	Fields      []queryField    `json:"fields"`
	AllFields   bool            `json:"allFields"`
	Filter      json.RawMessage `json:"filter"`
	Sort        []querySort     `json:"sort"`
	Limit       *int            `json:"limit"`
	ComponentTp string          `json:"componentType"`
	// AutoRecordScope: only the rows of the current sale (session
	// parent). Context: only the person's chosen context record.
	AutoRecordScope bool   `json:"autoRecordScope"`
	Context         string `json:"context"`
}

type queryField struct {
	Field            string   `json:"field"`
	RelationshipPath []string `json:"relationshipPath"`
	Property         string   `json:"property"`
}

type querySort struct {
	Field            string   `json:"field"`
	RelationshipPath []string `json:"relationshipPath"`
	Direction        string   `json:"direction"`
}

type queryBinding struct {
	Key      string       `json:"key"`
	SharedID string       `json:"sharedId"`
	Fields   []queryField `json:"fields"`
}

type dataStep struct {
	Key           string          `json:"key"`
	Kind          string          `json:"kind"` // get|create|update|delete|foreach-query
	Command       string          `json:"command"`
	Object        string          `json:"object"`
	Criteria      []stepCriterion `json:"criteria"`
	Fields        []stepField     `json:"fields"`
	ID            json.RawMessage `json:"id"`
	Alias         string          `json:"alias"`
	SharedQueryID string          `json:"sharedQueryId"`
}

type stepCriterion struct {
	Field            string          `json:"field"`
	RelationshipPath []string        `json:"relationshipPath"`
	Operator         string          `json:"operator"`
	Value            json.RawMessage `json:"value"`
}

type stepField struct {
	Field            string          `json:"field"`
	RelationshipPath []string        `json:"relationshipPath"`
	Value            json.RawMessage `json:"value"`
}

type sharedAggregate struct {
	ID            string          `json:"id"`
	Key           string          `json:"key"`
	Bindings      []string        `json:"bindings"`
	Aggregate     string          `json:"aggregate"`
	Function      string          `json:"function"`
	Object        string          `json:"object"`
	ValueField    *queryField     `json:"valueField"`
	Criteria      []stepCriterion `json:"criteria"`
	SharedQueryID string          `json:"sharedQueryId"`
}

type sharedTable struct {
	ID            string          `json:"id"`
	Key           string          `json:"key"`
	Object        string          `json:"object"`
	Source        json.RawMessage `json:"source"`
	Columns       json.RawMessage `json:"columns"`
	SharedQueryID string          `json:"sharedQueryId"`
}

type collection struct {
	Key   string            `json:"key"`
	Name  string            `json:"name"`
	Items []json.RawMessage `json:"items"`
}

type verifyPinRef struct {
	Key  string            `json:"key"`
	Args []json.RawMessage `json:"args"`
}

// indexHint is one object+field used in filters/sorts; the server
// ensures a matching index at load (Postgres mode).
type indexHint struct {
	Object           string   `json:"object"`
	Field            string   `json:"field"`
	RelationshipPath []string `json:"relationshipPath"`
	Uses             []string `json:"uses"`
	Count            int      `json:"count"`
}

type preloadPlan struct {
	Page              string   `json:"page"`
	Kind              string   `json:"kind"`
	Preload           []string `json:"preload"`
	OnDemand          []string `json:"onDemand"`
	AggregatePreload  []string `json:"aggregatePreload"`
	AggregateOnDemand []string `json:"aggregateOnDemand"`
}

type blockedItem struct {
	Key    string `json:"key"`
	Reason string `json:"reason"`
}

type permissionsPackage struct {
	TenantID        string   `json:"tenantId"`
	AppID           string   `json:"appId"`
	Version         int64    `json:"version"`
	Source          string   `json:"source"`
	DenyByDefault   bool     `json:"denyByDefault"`
	Pages           []string `json:"pages"`
	CustomPermNames []string `json:"customPermissions"`
	Roles           []role   `json:"roles"`
}

type role struct {
	Name            string                     `json:"name"`
	Objects         map[string]objectRights    `json:"objects"`
	AppAccess       appAccess                  `json:"appAccess"`
	Pages           map[string]bool            `json:"pages"`
	Deny            roleDeny                   `json:"deny"`
	CustomPerms     map[string]bool            `json:"customPermissions"`
	OtherResources  []otherResource            `json:"otherResources"`
	StoreScopeField string                     `json:"-"`
	raw             map[string]json.RawMessage `json:"-"`
}

type objectRights struct {
	Create    bool                   `json:"create"`
	Read      bool                   `json:"read"`
	Edit      bool                   `json:"edit"`
	Delete    bool                   `json:"delete"`
	ViewAll   bool                   `json:"viewAll"`
	ModifyAll bool                   `json:"modifyAll"`
	Fields    map[string]fieldRights `json:"fields"`
}

type fieldRights struct {
	Read   bool `json:"read"`
	Create bool `json:"create"`
	Edit   bool `json:"edit"`
	Delete bool `json:"delete"`
}

type appAccess struct {
	Read   bool `json:"read"`
	Manage bool `json:"manage"`
}

type roleDeny struct {
	Objects     map[string]map[string]bool `json:"objects"`
	Pages       map[string]bool            `json:"pages"`
	CustomPerms map[string]bool            `json:"customPermissions"`
}

type otherResource struct {
	Resource string `json:"resource"`
	Action   string `json:"action"`
	Effect   string `json:"effect"`
}

// tenantPackage is one loaded, validated app version.
type tenantPackage struct {
	app         App
	dir         string
	manifest    manifest
	ui          uiPackage
	functions   functionsPackage
	data        dataPackage
	permissions permissionsPackage
	pagesByKey  map[string]*uiPage
	// pageBindings are the formulas each page shows, by page key.
	pageBindings map[string][]pageBinding
	// linkedFields are the inputs linked to a field, by page key.
	linkedFields map[string][]linkedField
	// taps are the pages' plans for showing taps at once (tapplan.go).
	taps tapPlans
	// uiActions finds the action behind a TS page's "Button.click"
	// (actions.json, written by Publish GO): page -> key -> binding.
	uiActions map[string]map[string]uiActionRef
	// stamp tells whether the files changed since they were read.
	stamp string
	// before is the version served until this one (set by the reload).
	before *tenantPackage
	// indexed: its index hints are in place (set by the one reload at a time).
	indexed bool
}

type uiActionRef struct {
	BindingKey string `json:"bindingKey"`
	Event      string `json:"event"`
}

func (pkg *tenantPackage) homePage() string {
	if pkg.ui.HomePageAPIName != "" {
		return pkg.ui.HomePageAPIName
	}
	return pkg.manifest.HomePageAPIName
}

// packageSnapshot is immutable once published; Reload builds a new
// one and swaps the pointer.
type packageSnapshot struct {
	byTenantApp map[string]*tenantPackage // tenantId + "/" + appId -> current
	byTenantAPI map[string]*tenantPackage // tenantId + "/" + appApi -> current
	versions    map[string]*tenantPackage // tenantId/appId/version
}

type packageLoader struct {
	root     string
	snapshot atomic.Pointer[packageSnapshot]
	// validate, when set, checks a loaded package before it may
	// serve (named credentials exist by name). A failed version is
	// skipped and the last good version keeps serving.
	validate func(pkg *tenantPackage) error
}

func newPackageLoader(root string) *packageLoader {
	loader := &packageLoader{root: root}
	loader.snapshot.Store(&packageSnapshot{
		byTenantApp: map[string]*tenantPackage{},
		byTenantAPI: map[string]*tenantPackage{},
		versions:    map[string]*tenantPackage{},
	})
	return loader
}

func (loader *packageLoader) current(tenantID, appID string) *tenantPackage {
	return loader.snapshot.Load().byTenantApp[tenantID+"/"+appID]
}

func (loader *packageLoader) currentByAPI(tenantID, appAPI string) *tenantPackage {
	return loader.snapshot.Load().byTenantAPI[tenantID+"/"+appAPI]
}

// currentByAPIFold is currentByAPI ignoring letter case of the app API name
// (URLs are lower case: /quidtill_go/ for app quidtill or Quidtill).
func (loader *packageLoader) currentByAPIFold(tenantID, appAPI string) *tenantPackage {
	snapshot := loader.snapshot.Load()
	if pkg := snapshot.byTenantAPI[tenantID+"/"+appAPI]; pkg != nil {
		return pkg
	}
	prefix := tenantID + "/"
	for key, pkg := range snapshot.byTenantAPI {
		if strings.HasPrefix(key, prefix) && strings.EqualFold(key[len(prefix):], appAPI) {
			return pkg
		}
	}
	return nil
}

func (loader *packageLoader) version(app App) *tenantPackage {
	key := fmt.Sprintf("%s/%s/%d", app.TenantID, app.AppID, app.Version)
	if pkg := loader.snapshot.Load().versions[key]; pkg != nil {
		return pkg
	}
	return loader.current(app.TenantID, app.AppID)
}

func (loader *packageLoader) all() []*tenantPackage {
	snapshot := loader.snapshot.Load()
	packages := make([]*tenantPackage, 0, len(snapshot.byTenantApp))
	for _, pkg := range snapshot.byTenantApp {
		packages = append(packages, pkg)
	}
	sort.Slice(packages, func(i, j int) bool {
		if packages[i].app.TenantID != packages[j].app.TenantID {
			return packages[i].app.TenantID < packages[j].app.TenantID
		}
		return packages[i].app.AppAPI < packages[j].app.AppAPI
	})
	return packages
}

// reload scans the tenant tree and atomically publishes the newest
// valid version of every app. A broken or blocked version never
// replaces a working one; its error is reported and the old snapshot
// entry stays.
//
// Only the served version of an app is in memory; the older ones stay on
// disk, to go back to. The version served just before is kept while it is
// the newest one behind it, for the screens still open on it. Files that did
// not change are not read again.
func (loader *packageLoader) reload() error {
	tenantsDir := filepath.Join(loader.root, "tenants")
	tenantEntries, err := os.ReadDir(tenantsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	next := &packageSnapshot{
		byTenantApp: map[string]*tenantPackage{},
		byTenantAPI: map[string]*tenantPackage{},
		versions:    map[string]*tenantPackage{},
	}
	previous := loader.snapshot.Load()
	var firstError error
	for _, tenantEntry := range tenantEntries {
		if !tenantEntry.IsDir() {
			continue
		}
		tenantID := tenantEntry.Name()
		appsDir := filepath.Join(tenantsDir, tenantID, "apps")
		appEntries, err := os.ReadDir(appsDir)
		if err != nil {
			continue
		}
		for _, appEntry := range appEntries {
			if !appEntry.IsDir() {
				continue
			}
			appID := appEntry.Name()
			versionsDir := filepath.Join(appsDir, appID, "versions")
			versionEntries, err := os.ReadDir(versionsDir)
			if err != nil {
				continue
			}
			var versions []int64
			for _, versionEntry := range versionEntries {
				if version, err := strconv.ParseInt(versionEntry.Name(), 10, 64); err == nil {
					versions = append(versions, version)
				}
			}
			sort.Slice(versions, func(i, j int) bool { return versions[i] > versions[j] })
			// current.json pointer wins over highest version:
			// instant rollback = flip the pointer, no rebuild.
			pointerVersion, hasPointer, pointerErr := readCurrentPointer(appsDir, appID)
			if pointerErr != nil && firstError == nil {
				firstError = pointerErr
			}
			loadedCurrent := false
			for _, version := range versions {
				isCurrent := version == versions[0]
				if hasPointer {
					isCurrent = version == pointerVersion
				}
				if !isCurrent {
					continue
				}
				dir := filepath.Join(versionsDir, strconv.FormatInt(version, 10))
				key := fmt.Sprintf("%s/%s/%d", tenantID, appID, version)
				stamp := packageStamp(dir)
				pkg := previous.versions[key]
				if pkg == nil || stamp == "" || pkg.stamp != stamp {
					pkg, err = loadPackage(dir, tenantID, appID, version)
					if err == nil && loader.validate != nil {
						err = loader.validate(pkg)
					}
					if err != nil {
						if firstError == nil {
							firstError = err
						}
						continue
					}
					pkg.stamp = stamp
				}
				next.versions[key] = pkg
				if old := previous.byTenantApp[tenantID+"/"+appID]; old != nil {
					if old.app.Version != version {
						pkg.before = old
						old.before = nil
					} else if old != pkg {
						pkg.before = old.before
					}
				}
				if before := pkg.before; before != nil {
					next.versions[fmt.Sprintf("%s/%s/%d", tenantID, appID, before.app.Version)] = before
				}
				if !loadedCurrent {
					next.byTenantApp[tenantID+"/"+appID] = pkg
					if pkg.app.AppAPI != "" {
						next.byTenantAPI[tenantID+"/"+pkg.app.AppAPI] = pkg
					}
					loadedCurrent = true
				}
			}
			if !loadedCurrent {
				// Keep serving the last good version.
				if old := previous.byTenantApp[tenantID+"/"+appID]; old != nil {
					next.byTenantApp[tenantID+"/"+appID] = old
					if old.app.AppAPI != "" {
						next.byTenantAPI[tenantID+"/"+old.app.AppAPI] = old
					}
					next.versions[fmt.Sprintf("%s/%s/%d", tenantID, appID, old.app.Version)] = old
				}
			}
		}
	}
	loader.snapshot.Store(next)
	return firstError
}

// packageStamp is the size and time of a version's files; blank when one
// is missing.
func packageStamp(dir string) string {
	var stamp strings.Builder
	for _, name := range []string{"manifest.json", "ui.json", "functions.json", "data.json", "permissions.json", "actions.json"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil && name == "actions.json" {
			continue // a version without a TS app has none
		}
		if err != nil {
			return ""
		}
		fmt.Fprintf(&stamp, "%d:%d;", info.Size(), info.ModTime().UnixNano())
	}
	return stamp.String()
}

func loadPackage(dir, tenantID, appID string, version int64) (*tenantPackage, error) {
	read := func(name string, target any) (json.RawMessage, error) {
		content, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return nil, fmt.Errorf("%s: %w", filepath.Join(dir, name), err)
		}
		if err := json.Unmarshal(content, target); err != nil {
			return nil, fmt.Errorf("%s: %w", filepath.Join(dir, name), err)
		}
		return content, nil
	}
	pkg := &tenantPackage{dir: dir, pagesByKey: map[string]*uiPage{}}
	if _, err := read("manifest.json", &pkg.manifest); err != nil {
		return nil, err
	}
	if pkg.manifest.Status != "ok" {
		return nil, fmt.Errorf("%s: package status is %q, not ok", dir, pkg.manifest.Status)
	}
	if pkg.manifest.TenantID != tenantID || pkg.manifest.AppID != appID || pkg.manifest.Version != version {
		return nil, fmt.Errorf("%s: manifest identity %s/%s/v%d does not match folder %s/%s/v%d",
			dir, pkg.manifest.TenantID, pkg.manifest.AppID, pkg.manifest.Version, tenantID, appID, version)
	}
	rawUI, err := read("ui.json", &pkg.ui)
	if err != nil {
		return nil, err
	}
	pkg.ui.raw = rawUI
	rawFunctions, err := read("functions.json", &pkg.functions)
	if err != nil {
		return nil, err
	}
	pkg.functions.raw = rawFunctions
	if _, err := read("data.json", &pkg.data); err != nil {
		return nil, err
	}
	if _, err := read("permissions.json", &pkg.permissions); err != nil {
		return nil, err
	}
	for name, identity := range map[string][3]any{
		"ui.json":          {pkg.ui.TenantID, pkg.ui.AppID, pkg.ui.Version},
		"functions.json":   {pkg.functions.TenantID, pkg.functions.AppID, pkg.functions.Version},
		"data.json":        {pkg.data.TenantID, pkg.data.AppID, pkg.data.Version},
		"permissions.json": {pkg.permissions.TenantID, pkg.permissions.AppID, pkg.permissions.Version},
	} {
		if identity[0] != tenantID || identity[1] != appID || identity[2] != version {
			return nil, fmt.Errorf("%s: %s identity does not match manifest", dir, name)
		}
	}
	if len(pkg.data.Blocked) > 0 {
		return nil, fmt.Errorf("%s: data package has %d blocked items", dir, len(pkg.data.Blocked))
	}
	// Older packages (and the phone app's) have no TS pages.
	if content, err := os.ReadFile(filepath.Join(dir, "actions.json")); err == nil {
		if err := json.Unmarshal(content, &pkg.uiActions); err != nil {
			return nil, fmt.Errorf("%s: %w", filepath.Join(dir, "actions.json"), err)
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	pkg.app = App{TenantID: tenantID, AppID: appID, AppAPI: pkg.manifest.AppAPIName, Version: version}
	for index := range pkg.ui.Pages {
		page := &pkg.ui.Pages[index]
		key := page.VariantKey
		if key == "" {
			key = page.APIName
		}
		pkg.pagesByKey[key] = page
		if _, exists := pkg.pagesByKey[page.APIName]; !exists {
			pkg.pagesByKey[page.APIName] = page
		}
	}
	pkg.data.queriesByID = map[string]*sharedQuery{}
	for index := range pkg.data.Queries {
		query := &pkg.data.Queries[index]
		pkg.data.queriesByID[query.ID] = query
	}
	pkg.data.aggregatesByID = map[string]*sharedAggregate{}
	for index := range pkg.data.Aggregates {
		aggregate := &pkg.data.Aggregates[index]
		pkg.data.aggregatesByID[aggregate.ID] = aggregate
	}
	pkg.data.preloadByPage = map[string]*preloadPlan{}
	for index := range pkg.data.Preload {
		plan := &pkg.data.Preload[index]
		pkg.data.preloadByPage[plan.Page] = plan
	}
	pkg.functions.bindings = map[string]*binding{}
	for key, raw := range pkg.functions.Bindings {
		parsed, err := parseBinding(raw)
		if err != nil {
			return nil, fmt.Errorf("%s: binding %s: %w", dir, key, err)
		}
		pkg.functions.bindings[key] = parsed
	}
	pkg.pageBindings = indexPageBindings(pkg.functions.bindings)
	pkg.linkedFields = indexLinkedFields(pkg.ui.Pages)
	return pkg, nil
}

// readCurrentPointer reads tenants/<t>/apps/<app>/current.json
// ({"version":n}). Absent = no pointer (highest version serves).
// Present but invalid = error; caller keeps last good version.
func readCurrentPointer(appsDir, appID string) (int64, bool, error) {
	path := filepath.Join(appsDir, appID, "current.json")
	content, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, false, nil
		}
		return 0, true, err
	}
	var pointer struct {
		Version int64 `json:"version"`
	}
	if err := json.Unmarshal(content, &pointer); err != nil || pointer.Version <= 0 {
		return 0, true, fmt.Errorf("%s: invalid current pointer", path)
	}
	return pointer.Version, true, nil
}

// currentPointerMtimes snapshots every current.json mtime, for the
// reload watcher. Missing tree = empty.
func (loader *packageLoader) currentPointerMtimes() map[string]int64 {
	mtimes := map[string]int64{}
	tenantsDir := filepath.Join(loader.root, "tenants")
	tenantEntries, err := os.ReadDir(tenantsDir)
	if err != nil {
		return mtimes
	}
	for _, tenantEntry := range tenantEntries {
		appsDir := filepath.Join(tenantsDir, tenantEntry.Name(), "apps")
		appEntries, err := os.ReadDir(appsDir)
		if err != nil {
			continue
		}
		for _, appEntry := range appEntries {
			path := filepath.Join(appsDir, appEntry.Name(), "current.json")
			if info, err := os.Stat(path); err == nil {
				mtimes[path] = info.ModTime().UnixNano()
			}
		}
	}
	return mtimes
}

// picklistValueNames accepts ["A","B"] or [{"value":"A","sortOrder":1},...]
// (the contract shape), in saved sort order.
func picklistValueNames(data json.RawMessage) []string {
	var names []string
	if json.Unmarshal(data, &names) == nil {
		return names
	}
	names = nil // a failed decode can leave empty entries behind
	var entries []struct {
		Value     string   `json:"value"`
		APIName   string   `json:"apiName"`
		SortOrder *float64 `json:"sortOrder"`
	}
	if json.Unmarshal(data, &entries) != nil {
		return nil
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].SortOrder == nil || entries[j].SortOrder == nil {
			return false
		}
		return *entries[i].SortOrder < *entries[j].SortOrder
	})
	for _, entry := range entries {
		value := entry.Value
		if value == "" {
			value = entry.APIName
		}
		if value != "" {
			names = append(names, value)
		}
	}
	return names
}
