# Dropped properties (not widget parameters)

Host-handled keys are resolved by generated code / the Go server (layout nesting, data.json query filter/object/columns/sort, visible/disabled binding state, page code). Runtime-ignored keys are dead in the web runtime and drop silently. Any other dropped key is a gap: listed here and in the publish warnings.

## Host-handled

- smart_card_grid.titleField: 1
- smart_card_grid.filterFormula: 1
