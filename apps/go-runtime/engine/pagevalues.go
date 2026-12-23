package engine

import (
	"context"
	"reflect"
	"strings"
)

// Page values. A client sends what its page holds as nested values,
// in the words formulas use:
//
//	ThisPage: {CashBox: {Value, Text, Selected: {Id, Name, ...}}, Input: {recordId}}
//	event:    {recordId, value, ...}
//
// Names match in any case, as on the published page. The older flat
// spelling ("ThisPage.CashBox.Value") still reads.

// nestedValue follows path through nested values, any case.
func nestedValue(values map[string]Value, path []string) (Value, bool) {
	var current Value = values
	for _, part := range path {
		record, ok := current.(map[string]any)
		if !ok {
			return nil, false
		}
		next, found := record[part]
		if !found {
			for name, value := range record {
				if strings.EqualFold(name, part) {
					next, found = value, true
					break
				}
			}
		}
		if !found {
			return nil, false
		}
		current = next
	}
	return current, true
}

func childMap(parent map[string]any, name string) map[string]any {
	for existing, value := range parent {
		if strings.EqualFold(existing, name) {
			if child, ok := value.(map[string]any); ok {
				return child
			}
			delete(parent, existing)
			break
		}
	}
	child := map[string]any{}
	parent[name] = child
	return child
}

func putValue(parent map[string]any, name string, value Value) {
	for existing := range parent {
		if strings.EqualFold(existing, name) {
			parent[existing] = value
			return
		}
	}
	parent[name] = value
}

// SetPageValue gives one page part a new value, so the rest of the
// same action reads it: @ThisPage.CashBox.Value := 5. Returns value.
func SetPageValue(values map[string]Value, part string, value Value) Value {
	if values == nil || part == "" {
		return value
	}
	text := toText(value)
	child := childMap(childMap(values, "ThisPage"), part)
	putValue(child, "Value", value)
	putValue(child, "Text", text)
	selected := childMap(child, "Selected")
	for _, name := range []string{"Id", "Name", "Text"} {
		putValue(selected, name, text)
	}
	putValue(selected, "Value", value)
	putValue(selected, "Field", "")
	putValue(selected, "Criteria", "")
	return value
}

// SetPageProperty is the same for a property or a saved value of a
// page part: @ThisPage.PayBtn.Caption := "Pay".
func SetPageProperty(values map[string]Value, part string, property string, value Value) Value {
	if values == nil || part == "" || property == "" {
		return value
	}
	putValue(childMap(childMap(values, "ThisPage"), part), property, value)
	// Saved page values also stand on their own (activeCartId).
	putValue(values, property, value)
	return value
}

// changedPageNames lists the page parts whose values an action changed.
func changedPageNames(before map[string]Value, after map[string]Value) []string {
	parts := func(values map[string]Value) map[string]any {
		page, _ := nestedValue(values, []string{"ThisPage"})
		found, _ := page.(map[string]any)
		return found
	}
	old, names := parts(before), []string{}
	for name, value := range parts(after) {
		if previous, ok := nestedValue(old, []string{name}); !ok || !reflect.DeepEqual(previous, value) {
			names = append(names, name)
		}
	}
	return names
}

// clonePageValues copies the nested values, so a run that is rolled
// back and tried again starts from what the page sent.
func clonePageValues(values map[string]Value) map[string]Value {
	out := make(map[string]Value, len(values))
	for name, value := range values {
		if nested, ok := value.(map[string]any); ok {
			value = clonePageValues(nested)
		}
		out[name] = value
	}
	return out
}

// notePageValues keeps the values as the action left them: what the
// page shows next is worked out from those.
func notePageValues(ctx context.Context, values map[string]Value) {
	if cache := requestCacheFrom(ctx); cache != nil {
		cache.mu.Lock()
		cache.pageValues = values
		cache.mu.Unlock()
	}
}

func pageValuesAfter(ctx context.Context, sent map[string]Value) map[string]Value {
	if cache := requestCacheFrom(ctx); cache != nil {
		cache.mu.Lock()
		defer cache.mu.Unlock()
		if cache.pageValues != nil {
			return cache.pageValues
		}
	}
	return sent
}
