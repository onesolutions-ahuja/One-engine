// Taps that show at once. The page holds the rows its own actions read
// (sent by the GO server beside the page's data). A tap runs here first on
// those rows and the result is drawn; then the server runs the real action
// and its answer replaces the drawing. Anything the page does not hold is
// never guessed: that tap waits for the server.
//
// Same rules as the published app (web pageCodeRuntime.ts) and as the GO
// server's step runner (go-runtime/engine/steps.go).

import 'smart_formula.dart';

typedef SmartRow = Map<String, Object?>;

/// Ids of rows a tap made that are not saved yet.
const String smartNewRowPrefix = 'new:';

Map<String, Object?> _map(Object? value) => value is Map
    ? <String, Object?>{
        for (final MapEntry<Object?, Object?> entry in value.entries)
          '${entry.key}': entry.value,
      }
    : const <String, Object?>{};

List<Object?> _list(Object? value) => value is List ? value : const <Object?>[];

/// The id a value stands for: a row's own, or the value.
String smartRowId(Object? value) =>
    smartToText(value is Map ? value['Id'] : value);

/// What one page's actions and formulas are (GET .../plan).
class SmartTapPlan {
  SmartTapPlan(Map<String, Object?> answer)
      : actions = _map(_map(answer['plan'])['actions']),
        formulas = <SmartRow>[
          for (final Object? item in _list(_map(answer['plan'])['formulas']))
            _map(item),
        ],
        queries = <String, SmartRow>{
          for (final MapEntry<String, Object?> entry
              in _map(_map(answer['plan'])['queries']).entries)
            entry.key: _map(entry.value),
        },
        objects = <String, SmartRow>{
          for (final MapEntry<String, Object?> entry
              in _map(answer['objects']).entries)
            entry.key: _map(entry.value),
        },
        user = _map(_map(answer['person'])['user']),
        company = _map(_map(answer['person'])['company']),
        permissions = _map(_map(answer['person'])['permissions']),
        offsetMinutes =
            (_map(answer['person'])['offsetMinutes'] as num?)?.toInt() ?? 0;

  final Map<String, Object?> actions;
  final List<SmartRow> formulas;

  /// page/component -> the list it shows.
  final Map<String, SmartRow> queries;
  final Map<String, SmartRow> objects;
  final Map<String, Object?> user;
  final Map<String, Object?> company;
  final Map<String, Object?> permissions;
  final int offsetMinutes;

  List<Object?>? steps(String key, String event) {
    final Map<String, Object?> events = _map(actions[key]);
    final Object? found = events[event] ?? events[''];
    return found is List ? found : null;
  }
}

/// Rows of one read, held on the device.
class _Held {
  _Held(Map<String, Object?> saved)
      : object = '${saved['object']}',
        complete = saved['complete'] == true,
        criteria = _map(saved['criteria']),
        parentField = '${saved['parentField'] ?? ''}',
        parents = <String>{
          for (final Object? id in _list(saved['parents'])) '$id',
        },
        rows = <SmartRow>[
          for (final Object? row in _list(saved['rows'])) _map(row),
        ];

  final String object;
  final bool complete;
  final Map<String, Object?> criteria;
  final String parentField;
  final Set<String> parents;
  final List<SmartRow> rows;

  void addTo(_Held earlier) {
    // Rows listed earlier stay; what was read again is the newer one.
    rows.addAll(earlier.rows
        .where((SmartRow row) => !parents.contains('${row[parentField]}')));
    parents.addAll(earlier.parents);
  }

  bool answers(Map<String, Object?> wanted) =>
      complete &&
      criteria.entries.every((MapEntry<String, Object?> entry) =>
          wanted.containsKey(entry.key) &&
          _sameValue(entry.value, wanted[entry.key])) &&
      (parentField.isEmpty ||
          parents.contains(smartRowId(wanted[parentField])));
}

// The database tells capitals apart; formulas do not.
bool _sameValue(Object? a, Object? b) {
  if (a is String && b is String && a.trim().isNotEmpty) {
    return a == b ||
        (a.toLowerCase() != b.toLowerCase() && smartValuesEqual(a, b));
  }
  return smartValuesEqual(a, b);
}

/// One tap, run on the device.
class SmartTap {
  SmartTap(this.key, this.event, this.values);

  final String key;
  final String event;

  /// The page's values as the tap saw them.
  Map<String, Object?> values;

  /// Every read could be answered here.
  bool predicted = false;

  /// It saves rows (or does something else only the server can).
  bool saves = false;

  /// object -> id -> the row after the tap; null when deleted.
  Map<String, Map<String, SmartRow?>> rows =
      <String, Map<String, SmartRow?>>{};

  /// Object and provisional id of each row it makes, in order.
  List<(String, String)> made = <(String, String)>[];
  List<Map<Object?, Object?>> effects = <Map<Object?, Object?>>[];

  void _forget() {
    predicted = false;
    saves = false;
    rows = <String, Map<String, SmartRow?>>{};
    made = <(String, String)>[];
    effects = <Map<Object?, Object?>>[];
  }
}

/// The held rows of one page, the taps waiting for their answer, and what
/// the page shows because of them.
class SmartTaps {
  SmartTaps(this.plan);

  final SmartTapPlan plan;
  final Map<String, _Held> _sets = <String, _Held>{};
  final Map<String, Map<String, Object?>> _scopes =
      <String, Map<String, Object?>>{};
  Map<String, Object?> _known = <String, Object?>{};
  final List<SmartTap> waiting = <SmartTap>[];
  final Map<String, String> _savedIds = <String, String>{};
  int _made = 0;
  int _depth = 0;

  /// The list a component shows now, as the server last sent it.
  Object? Function(String key)? shown;

  /// Rows are held: taps can be tried here.
  bool get ready => _known.isNotEmpty;

  /// Takes the rows the server sent along.
  void hold(Object? answer) {
    final Map<String, Object?> held = _map(answer);
    if (held.isEmpty) return;
    _map(held['sets']).forEach((String key, Object? value) {
      final Map<String, Object?> saved = _map(value);
      final _Held next = _Held(saved);
      final _Held? earlier = _sets[key];
      if (saved['merge'] == true && earlier != null) next.addTo(earlier);
      _sets[key] = next;
    });
    _map(held['scopes']).forEach((String key, Object? value) {
      _scopes[key] = _map(value);
    });
    final Map<String, Object?> page = _map(held['page']);
    if (page.isNotEmpty) _known = page;
  }

  /// Ids of rows saved since a waiting tap was made, put in its values.
  Object? savedValues(Object? value) {
    if (value is String) return _savedIds[value] ?? value;
    if (value is List) return value.map(savedValues).toList();
    if (value is Map) {
      return <String, Object?>{
        for (final MapEntry<Object?, Object?> entry in value.entries)
          '${entry.key}': savedValues(entry.value),
      };
    }
    return value;
  }

  Map<String, Object?> saved(Map<String, Object?> values) =>
      _savedIds.isEmpty ? values : _map(savedValues(values));

  /// What goes to the server never names a row it does not know.
  static Map<String, Object?> withoutNewRows(Map<String, Object?> values) {
    if (!namesNewRow(values)) return values;
    Object? clean(Object? value) => value is String
        ? (value.startsWith(smartNewRowPrefix) ? '' : value)
        : value is List
            ? value.map(clean).toList()
            : value is Map
                ? <String, Object?>{
                    for (final MapEntry<Object?, Object?> entry
                        in value.entries)
                      '${entry.key}': clean(entry.value),
                  }
                : value;
    return _map(clean(values));
  }

  static bool namesNewRow(Object? value) =>
      (value is String && value.startsWith(smartNewRowPrefix)) ||
      (value is List && value.any(namesNewRow)) ||
      (value is Map && value.values.any(namesNewRow));

  /// Runs a tap here. What it needs and the page does not hold leaves it
  /// unpredicted; nothing of it is shown then.
  SmartTap run(String key, String event, Map<String, Object?> values) {
    final SmartTap tap = SmartTap(key, event, values);
    _try(tap);
    return tap;
  }

  void _try(SmartTap tap) {
    final List<(String, String)> before = tap.made;
    tap._forget();
    if (!ready) return;
    try {
      _TapRun(this, tap, before).start();
      tap.predicted = true;
    } on SmartNotHeld {
      tap._forget();
    } on SmartFormulaError {
      // The server gives the message.
      tap._forget();
    }
  }

  /// The server answered [tap]: its rows are saved under [created] ids.
  void answered(SmartTap tap, Object? created) {
    waiting.remove(tap);
    final List<Map<String, Object?>> saved = <Map<String, Object?>>[
      for (final Object? item in _list(created)) _map(item),
    ];
    if (saved.length == tap.made.length) {
      for (int index = 0; index < saved.length; index++) {
        if (saved[index]['Object'] == tap.made[index].$1) {
          _savedIds[tap.made[index].$2] = '${saved[index]['ID']}';
        }
      }
    }
    again();
  }

  /// Waiting taps are worked out again on the rows held now.
  void again() {
    final List<SmartTap> taps = waiting.toList();
    waiting.clear();
    for (final SmartTap tap in taps) {
      if (tap.predicted) {
        tap.values = _map(savedValues(tap.values));
        _try(tap);
      }
      waiting.add(tap);
    }
  }

  Map<String, SmartRow?> _changed(String object) => <String, SmartRow?>{
        for (final SmartTap tap in waiting) ...?tap.rows[object],
      };

  Set<String> get _changedObjects => <String>{
        for (final SmartTap tap in waiting) ...tap.rows.keys,
      };

  /// What the page shows with the waiting taps on top of [base], the
  /// server's last answers by binding key: only what differs.
  Map<String, Object?> drawn(
      Map<String, Object?> base, Map<String, Object?> values) {
    final Set<String> objects = _changedObjects;
    return objects.isEmpty
        ? const <String, Object?>{}
        : _draw(base, values, objects, const <String>{});
  }

  /// What the page's own formulas give now that the parts called [names]
  /// changed.
  Map<String, Object?> after(Set<String> names, Map<String, Object?> base,
          Map<String, Object?> values) =>
      ready
          ? _draw(base, values, const <String>{}, <String>{
              for (final String name in names) name.toLowerCase(),
            })
          : const <String, Object?>{};

  Map<String, Object?> _draw(Map<String, Object?> base,
      Map<String, Object?> values, Set<String> objects, Set<String> names) {
    final Map<String, Object?> out = <String, Object?>{};
    final Map<String, List<SmartRow>> perRow = <String, List<SmartRow>>{};
    for (final SmartRow formula in plan.formulas) {
      if (formula['scope'] == 'row') {
        (perRow[_componentKey(formula)] ??= <SmartRow>[]).add(formula);
      }
    }
    plan.queries.forEach((String key, SmartRow query) {
      final Map<String, Object?> result = _map(base[key]);
      if (result['Records'] is! List || query['fixed'] == true) return;
      final List<SmartRow> formulas = perRow[key] ?? const <SmartRow>[];
      final bool own = objects.contains(query['object']);
      if (!own &&
          !formulas.any((SmartRow formula) =>
              _reads(formula['node'], objects, names))) {
        return;
      }
      try {
        final Map<String, Object?>? next =
            _drawList(key, query, result, formulas, own, objects, names, values);
        if (next != null) out[key] = next;
      } on SmartNotHeld {
        // The list waits for the server.
      } on SmartFormulaError {
        // So does a list whose rule fails here.
      }
    });
    for (final SmartRow formula in plan.formulas) {
      if (formula['scope'] == 'row') continue;
      final String component = _componentKey(formula);
      final Object? node = formula['node'];
      final bool moved = out.containsKey(component) && _readsRow(node);
      if (!moved && !_reads(node, objects, names)) continue;
      final Map<String, Object?> result =
          _map(out[component] ?? base[component]);
      final List<Object?> rows = _list(result['Records']);
      Object? value;
      try {
        value = smartEvaluate(
          node,
          _RowRead(this, values, '${plan.queries[component]?['object'] ?? ''}',
              rows.isEmpty ? null : _map(rows.first),
              plan.queries[component]),
        );
      } on SmartNotHeld {
        continue;
      } on SmartFormulaError {
        value = 'FORMULAERROR';
      }
      // Rows of their own (COLLECTION) come from the server.
      if (value is List) continue;
      // A picture is looked for in the next rows too: the server does that.
      if (formula['property'] == 'imageSource' && smartIsBlank(value)) continue;
      out['${formula['key']}'] = value;
      if (formula['scope'] == 'text') {
        out['$component/@text'] = smartToText(value);
      } else if (formula['scope'] == 'value') {
        out['$component/@value'] = value;
      }
    }
    return out;
  }

  String _componentKey(SmartRow formula) =>
      '${'${formula['key']}'.split('/').first}/${formula['component']}';

  Map<String, Object?>? _drawList(
      String key,
      SmartRow query,
      Map<String, Object?> result,
      List<SmartRow> formulas,
      bool own,
      Set<String> objects,
      Set<String> names,
      Map<String, Object?> values) {
    final String object = '${query['object']}';
    final Map<String, SmartRow?> changed =
        own ? _changed(object) : const <String, SmartRow?>{};
    final List<SmartRow> before = <SmartRow>[
      for (final Object? row in _list(result['Records'])) _map(row),
    ];
    final bool all = smartToText(result['NextCursor']).isEmpty;
    final Set<String> seen = <String>{};
    final List<SmartRow> rows = <SmartRow>[];
    int total = (result['Total'] as num?)?.toInt() ?? before.length;

    void add(SmartRow row, {required bool fresh}) {
      final SmartRow drawn = <String, Object?>{...row};
      if (formulas.isNotEmpty) {
        final Map<String, Object?> props = <String, Object?>{
          ..._map(row['__props']),
        };
        for (final SmartRow formula in formulas) {
          final String property = '${formula['property']}';
          if (!fresh &&
              props.containsKey(property) &&
              !_reads(formula['node'], objects, names)) {
            continue;
          }
          try {
            props[property] = smartEvaluate(
                formula['node'], _RowRead(this, values, object, row, query));
          } on SmartNotHeld {
            // Known from the server: still right enough. A new row with a
            // hole in it is not shown.
            if (!props.containsKey(property)) rethrow;
          } on SmartFormulaError {
            props[property] = 'FORMULAERROR';
          }
        }
        drawn['__props'] = props;
      }
      rows.add(drawn..remove('__fields'));
    }

    for (final SmartRow row in before) {
      final String id = smartRowId(row);
      seen.add(id);
      if (!changed.containsKey(id)) {
        add(row, fresh: false);
        continue;
      }
      final SmartRow? next = changed[id];
      final SmartRow? merged =
          next == null ? null : <String, Object?>{...row, ...next};
      // This list's own fields are known too.
      final Object? some = merged?.remove('__fields');
      if (some is List && query['allFields'] != true) {
        merged!['__fields'] = <Object?>[...some, ..._list(query['fields'])];
      }
      if (merged != null && _belongs(key, query, object, merged, values)) {
        add(merged, fresh: true);
      } else {
        total--;
      }
    }
    changed.forEach((String id, SmartRow? row) {
      if (row == null || seen.contains(id)) return;
      if (!_belongs(key, query, object, row, values)) return;
      total++;
      // Not the last batch of a long list: it comes when scrolled to.
      if (all) add(row, fresh: true);
    });
    final List<Object?> sorts = _list(query['sort']);
    if (own && sorts.isNotEmpty) _sort(rows, sorts, object, query, values);
    return <String, Object?>{...result, 'Records': rows, 'Total': total};
  }

  void _sort(List<SmartRow> rows, List<Object?> sorts, String object,
      SmartRow query, Map<String, Object?> values) {
    Object? read(SmartRow row, Map<String, Object?> sort) =>
        _RowRead(this, values, object, row, query)
            .path(_fieldPath(sort));
    final List<(SmartRow, List<Object?>, int)> keyed =
        <(SmartRow, List<Object?>, int)>[
      for (int index = 0; index < rows.length; index++)
        (
          rows[index],
          <Object?>[
            for (final Object? sort in sorts) read(rows[index], _map(sort)),
          ],
          index,
        ),
    ];
    keyed.sort((
      (SmartRow, List<Object?>, int) a,
      (SmartRow, List<Object?>, int) b,
    ) {
      for (int index = 0; index < sorts.length; index++) {
        final int order = smartCompareValues(a.$2[index], b.$2[index]);
        if (order != 0) {
          return _map(sorts[index])['direction'] == 'desc' ? -order : order;
        }
      }
      return a.$3.compareTo(b.$3);
    });
    for (int index = 0; index < rows.length; index++) {
      rows[index] = keyed[index].$1;
    }
  }

  /// Field, or lookup then field, of a saved filter or sort.
  static List<String> _fieldPath(Map<String, Object?> saved) {
    final String field = '${saved['field'] ?? ''}';
    final List<String> path = <String>[
      for (final Object? part in _list(saved['relationshipPath'])) '$part',
    ];
    if (path.isEmpty) return <String>[field];
    return path.last == field || path.length > 1 ? path : <String>[...path, field];
  }

  bool _belongs(String key, SmartRow query, String object, SmartRow row,
      Map<String, Object?> values) {
    if (query['scoped'] == true) {
      final Map<String, Object?>? scope = _scopes[key];
      if (scope == null) throw const SmartNotHeld('the current sale');
      final bool same = scope.isNotEmpty &&
          scope.entries.every((MapEntry<String, Object?> entry) =>
              _sameValue(row[entry.key], entry.value));
      // The first item of a new sale: the sale itself is new too.
      final bool opened = scope.isEmpty &&
          row.values.any((Object? value) =>
              value is String && _isNewSale(value, values));
      if (!same && !opened) return false;
    }
    return _passes(
        query['filter'], _RowRead(this, values, object, row, query));
  }

  bool _isNewSale(String id, Map<String, Object?> values) {
    if (!id.startsWith(smartNewRowPrefix)) return false;
    for (final SmartTap tap in waiting) {
      for (final Map<String, SmartRow?> rows in tap.rows.values) {
        final SmartRow? sale = rows[id];
        if (sale != null &&
            !smartIsBlank(sale['SessionKey']) &&
            sale['SessionKey'] == smartWalkPath(_known, <String>['Session', 'Id'])) {
          return true;
        }
      }
    }
    return false;
  }

  /// A saved list filter (data.json) on one row (engine convertFilter).
  bool _passes(Object? raw, _RowRead row) {
    if (raw == null) return true;
    final Map<String, Object?> node = _map(raw);
    Object? value(Object? saved) =>
        saved is Map ? smartEvaluate(saved, row.page) : saved;
    switch (node['op']) {
      case 'and':
        return _list(node['children'])
            .every((Object? child) => _passes(child, row));
      case 'or':
        final List<Object?> children = _list(node['children']);
        return children.isEmpty ||
            children.any((Object? child) => _passes(child, row));
      case 'not':
        return !_passes(node['child'], row);
      case 'const':
        return smartTruthy(value(node['value']));
      case 'if':
        return smartTruthy(value(node['condition']))
            ? _passes(node['then'], row)
            : _passes(node['else'], row);
      case 'expression-test':
        return smartTruthy(smartEvaluate(node['expression'], row));
    }
    return _leaf('${node['op']}', row.path(_fieldPath(node)),
        value(node['value']));
  }

  static bool _leaf(String op, Object? value, Object? wanted) {
    final bool blank = smartIsBlank(value);
    switch (op) {
      case 'isBlank':
        return blank;
      case 'isNotBlank':
        return !blank;
      case 'eq':
        return smartIsBlank(wanted) ? blank : !blank && _sameValue(value, wanted);
      case 'ne':
        return smartIsBlank(wanted) ? !blank : blank || !_sameValue(value, wanted);
      case 'lt':
        return !blank && smartCompareValues(value, wanted) < 0;
      case 'lte':
        return !blank && smartCompareValues(value, wanted) <= 0;
      case 'gt':
        return !blank && smartCompareValues(value, wanted) > 0;
      case 'gte':
        return !blank && smartCompareValues(value, wanted) >= 0;
      case 'contains':
        return smartToText(value)
            .toLowerCase()
            .contains(smartToText(wanted).toLowerCase());
      case 'startsWith':
        return smartToText(value)
            .toLowerCase()
            .startsWith(smartToText(wanted).toLowerCase());
      case 'in':
        return _list(wanted).any((Object? item) => _sameValue(value, item));
    }
    throw SmartNotHeld('filter $op');
  }

  /// Whether a formula can give something else now.
  bool _reads(Object? node, Set<String> objects, Set<String> names) {
    if (node is List) {
      return node.any((Object? item) => _reads(item, objects, names));
    }
    if (node is! Map) return false;
    if (node['kind'] == 'reference') {
      if (names.isEmpty || node['scope'] != 'ThisPage') return false;
      return smartReferencePath(node)
          .any((String part) => names.contains(part.toLowerCase()));
    }
    final List<Object?> args = _list(node['args']);
    if (node['kind'] == 'call' &&
        (smartAggregates.contains(node['name']) || node['name'] == 'TABLE') &&
        args.isNotEmpty &&
        objects.contains(smartObjectArgument(args.first))) {
      return true;
    }
    return _reads(node['left'], objects, names) ||
        _reads(node['right'], objects, names) ||
        _reads(node['value'], objects, names) ||
        _reads(args, objects, names);
  }

  static bool _readsRow(Object? node) {
    if (node is List) return node.any(_readsRow);
    if (node is! Map) return false;
    if (node['kind'] == 'reference') {
      return const <String>{'object', 'record', 'variable'}
          .contains(node['scope']);
    }
    return _readsRow(node['left']) ||
        _readsRow(node['right']) ||
        _readsRow(node['value']) ||
        _readsRow(node['args']);
  }
}

/// What formulas read of the page and the person.
class _PageRead implements SmartFormulaSource {
  _PageRead(this.taps, this.values);

  final SmartTaps taps;
  final Map<String, Object?> values;

  @override
  int get offsetMinutes => taps.plan.offsetMinutes;

  /// The rows as the waiting taps leave them.
  Map<String, SmartRow?> changedRows(String object) => taps._changed(object);

  Object? input(List<List<String>> spellings) {
    for (final List<String> path in spellings) {
      final Object? found = smartWalkPath(values, path);
      if (found != null) return found;
    }
    return null;
  }

  @override
  Object? reference(String scope, List<String> path) {
    if (path.isEmpty) return null;
    final String first = path.first.toLowerCase();
    switch (scope) {
      case 'ThisPage':
        if (const <String>{'session', 'till', 'device'}.contains(first)) {
          return smartWalkPath(taps._known, path);
        }
        return input(<List<String>>[
          <String>['ThisPage', ...path],
          path,
        ]);
      case 'session':
        if (path.last.toLowerCase() == 'id') {
          return smartWalkPath(taps._known, const <String>['Session', 'Id']);
        }
        return input(<List<String>>[
          <String>[scope, ...path],
          path,
        ]);
      case 'ThisTenant':
        return _tenant(first, path.sublist(1));
      case 'event' || 'state' || 'navigate' || 'filter':
        return input(<List<String>>[
          <String>[scope, ...path],
          path,
        ]);
      case 'Pages' || 'Reports':
        return null;
      case 'variable':
        return input(<List<String>>[
          path,
          <String>[path.first],
        ]);
      case 'object':
        return input(<List<String>>[path]);
    }
    throw SmartNotHeld('@$scope');
  }

  Object? _tenant(String subject, List<String> path) {
    if (path.isEmpty) return null;
    final SmartTapPlan plan = taps.plan;
    switch (subject) {
      case 'user':
        final String field = path.first.toLowerCase();
        return field == 'cartid' ? null : plan.user[field];
      case 'company':
        final String field = path.first.toLowerCase();
        if (field != 'id' && !plan.company.containsKey(field)) {
          throw SmartNotHeld('@ThisTenant.Company.$field');
        }
        return plan.company[field];
      case 'permission':
        final Object? allowed =
            plan.permissions[path.join('.').toLowerCase()];
        if (allowed == null) throw const SmartNotHeld('a permission');
        return allowed;
    }
    return null;
  }

  Set<String> _later(String object) => <String>{
        for (final Object? field in _list(taps.plan.objects[object]?['later']))
          '$field',
      };

  /// A field of a held row. A field the page was not sent, or that only a
  /// save fills in, is not a blank.
  Object? field(String object, SmartRow row, String name,
      [SmartRow? query]) {
    if (row.containsKey(name)) return row[name];
    final Object? found = smartFieldOf(row, name);
    if (found != null) return found;
    final Map<String, Object?> computed =
        _map(taps.plan.objects[object]?['computed']);
    if (computed.containsKey(name)) {
      return _compute(object, row, _map(computed[name]), query);
    }
    if (smartRowId(row).startsWith(smartNewRowPrefix)) {
      if (_later(object).contains(name)) throw SmartNotHeld('$object.$name');
      return null;
    }
    Object? partial = row['__fields'];
    if (partial == null && query != null && query['allFields'] != true) {
      partial = query['fields'];
    }
    if (partial is List && !partial.contains(name) && name != 'Id') {
      throw SmartNotHeld('$object.$name');
    }
    return null;
  }

  Object? _compute(String object, SmartRow row, Map<String, Object?> formula,
      SmartRow? query) {
    if (taps._depth > 5) throw const SmartNotHeld('a deep formula');
    taps._depth++;
    try {
      final Object? value = smartEvaluate(
          formula['node'], _RowRead(taps, values, object, row, query, this));
      if (value == null) return null;
      return switch ('${formula['type']}') {
        'number' || 'currency' || 'percent' => smartToNumber(value),
        'checkbox' || 'boolean' => smartTruthy(value),
        'text' || 'string' => smartToText(value),
        _ => value is String ? value : throw const SmartNotHeld('its type'),
      };
    } finally {
      taps._depth--;
    }
  }

  Object? related(String object, SmartRow row, List<String> path,
      [SmartRow? query]) {
    final Object? value = field(object, row, path.first, query);
    if (path.length == 1) return value;
    if (value is Map) return smartWalkPath(value, path.sublist(1));
    if (smartIsBlank(value)) return null;
    final Object? target =
        _map(taps.plan.objects[object]?['related'])[path.first];
    if (target is! String) throw SmartNotHeld('$object.${path.first}');
    final SmartRow? other = byId(target, smartToText(value));
    return other == null ? null : related(target, other, path.sublist(1));
  }

  /// One row, wherever the page has it; null when it was deleted.
  SmartRow? byId(String object, String id) {
    final Map<String, SmartRow?> changed = changedRows(object);
    if (changed.containsKey(id)) return changed[id];
    for (final _Held held in taps._sets.values) {
      if (held.object != object) continue;
      for (final SmartRow row in held.rows) {
        if (smartRowId(row) == id) return row;
      }
    }
    for (final MapEntry<String, SmartRow> entry
        in taps.plan.queries.entries) {
      if (entry.value['object'] != object) continue;
      for (final Object? shown
          in _list(_map(taps.shown?.call(entry.key))['Records'])) {
        if (shown is Map && smartRowId(shown) == id) {
          return <String, Object?>{
            ..._map(shown)..remove('__props'),
            if (entry.value['allFields'] != true)
              '__fields': entry.value['fields'] ?? const <Object?>[],
          };
        }
      }
    }
    throw SmartNotHeld('$object $id');
  }

  /// All rows that match, or [SmartNotHeld].
  List<SmartRow> rowsOf(String object, List<(String, Object?)> asked) {
    final List<(String, Object?)> criteria = <(String, Object?)>[
      for (final (String, Object?) item in asked)
        (
          item.$1,
          item.$2 is _Row
              ? smartRowId((item.$2! as _Row).row)
              : item.$2 is Map
                  ? smartRowId(item.$2)
                  : item.$2,
        ),
    ];
    final Map<String, Object?> plain = <String, Object?>{
      for (final (String, Object?) item in criteria)
        if (!item.$1.contains('.')) item.$1: item.$2,
    };
    final Map<String, SmartRow?> changed = changedRows(object);
    List<SmartRow>? base;
    if (plain.values.any((Object? value) =>
        value is String && value.startsWith(smartNewRowPrefix))) {
      // Nothing saved can point at a row that is not saved yet.
      base = const <SmartRow>[];
    }
    if (base == null && !smartIsBlank(plain['Id'])) {
      try {
        final SmartRow? row = byId(object, smartRowId(plain['Id']));
        base = <SmartRow>[if (row != null) row];
      } on SmartNotHeld {
        base = null;
      }
    }
    if (base == null) {
      for (final _Held held in taps._sets.values) {
        if (held.object == object && held.answers(plain)) {
          base = held.rows;
          break;
        }
      }
    }
    if (base == null) throw SmartNotHeld('$object rows');
    final Set<String> seen = <String>{};
    final List<SmartRow> rows = <SmartRow>[];
    void add(SmartRow row) {
      for (final (String, Object?) item in criteria) {
        final Object? value = related(object, row, item.$1.split('.'));
        final bool same = smartIsBlank(item.$2)
            ? smartIsBlank(value)
            : !smartIsBlank(value) &&
                _sameValue(value, item.$2);
        if (!same) return;
      }
      rows.add(row);
    }

    for (final SmartRow row in base) {
      final String id = smartRowId(row);
      if (!seen.add(id)) continue;
      if (!changed.containsKey(id)) {
        add(row);
      } else if (changed[id] case final SmartRow next) {
        add(next);
      }
    }
    changed.forEach((String id, SmartRow? row) {
      if (row != null && seen.add(id)) add(row);
    });
    return rows;
  }

  @override
  num aggregate(String function, String object, String field,
      List<(String, Object?)> criteria) {
    final List<SmartRow> rows = rowsOf(object, criteria);
    if (function == 'COUNTIFS') return rows.length;
    final List<num> numbers = <num>[
      for (final SmartRow row in rows)
        if (this.field(object, row, field) case final Object value)
          if (value is num)
            value
          else if (value is bool)
            value ? 1 : 0
          else if (value is String && num.tryParse(value.trim()) != null)
            num.parse(value.trim()),
    ];
    if (numbers.isEmpty) return 0;
    final num sum = numbers.reduce((num a, num b) => a + b);
    return switch (function) {
      'SUMIFS' => sum,
      'AVERAGEIFS' => sum / numbers.length,
      'MINIFS' => numbers.reduce((num a, num b) => b < a ? b : a),
      _ => numbers.reduce((num a, num b) => b > a ? b : a),
    };
  }
}

/// The same, for a formula that reads one row.
class _RowRead extends _PageRead {
  _RowRead(super.taps, super.values, this.object, this.row, this.query,
      [_PageRead? page])
      : page = page ?? _PageRead(taps, values);

  final String object;
  final SmartRow? row;
  final SmartRow? query;

  /// What the page says, without the row.
  final _PageRead page;

  @override
  Map<String, SmartRow?> changedRows(String object) => page.changedRows(object);

  Object? path(List<String> path) =>
      row == null ? null : related(object, row!, path, query);

  @override
  Object? reference(String scope, List<String> path) {
    if (row != null && path.isNotEmpty) {
      switch (scope) {
        case 'object':
          return path.length == 1
              ? (path.first.toLowerCase() == object.toLowerCase() ? row : null)
              : this.path(path.sublist(1));
        case 'record':
          return this.path(path);
        case 'variable':
          if (row!.containsKey(path.first) ||
              _map(taps.plan.objects[object]?['computed'])
                  .containsKey(path.first) ||
              _list(query?['fields']).contains(path.first)) {
            return this.path(path);
          }
      }
    }
    return page.reference(scope, path);
  }
}

class _ExitLoop implements Exception {
  const _ExitLoop();
}

class _ExitSub implements Exception {
  const _ExitSub();
}

/// The step runner on held rows.
class _TapRun extends _PageRead {
  _TapRun(SmartTaps taps, this.tap, this._before)
      : super(taps, _copy(tap.values));

  final SmartTap tap;

  // A tap worked out again keeps the ids it gave its rows.
  final List<(String, String)> _before;
  final Map<String, Object?> variables = <String, Object?>{};
  int _steps = 0;

  static Map<String, Object?> _copy(Map<String, Object?> values) =>
      <String, Object?>{
        for (final MapEntry<String, Object?> entry in values.entries)
          entry.key: entry.value is Map ? _copy(_map(entry.value)) : entry.value,
      };

  @override
  Map<String, SmartRow?> changedRows(String object) => <String, SmartRow?>{
        ...super.changedRows(object),
        ...?tap.rows[object],
      };

  @override
  Object? reference(String scope, List<String> path) {
    if ((scope == 'variable' || scope == 'object') &&
        path.isNotEmpty &&
        variables.containsKey(path.first)) {
      final Object? value = variables[path.first];
      if (path.length == 1) return value;
      if (value is _Row) {
        return value.row == null
            ? null
            : related(value.object, value.row!, path.sublist(1));
      }
      return smartWalkPath(value, path.sublist(1));
    }
    return super.reference(scope, path);
  }

  void start() {
    final List<String> parts = tap.event.split('__box');
    List<Object?>? steps = taps.plan.steps(tap.key, parts.first);
    if (steps == null) throw const SmartNotHeld('the action');
    String name = parts.first;
    for (final String answer in parts.skip(1)) {
      final int cut = answer.indexOf('__');
      final int number = int.parse(answer.substring(0, cut));
      final List<Map<String, Object?>> boxes = _boxes(steps!);
      if (number > boxes.length) throw const SmartNotHeld('the message box');
      final bool no = answer.substring(cut + 2) == 'no';
      steps = _list(boxes[number - 1][no ? 'elseBody' : 'body']);
      name = '${name}__box$answer';
    }
    _event = name;
    _numbers = <Object, int>{};
    final List<Map<String, Object?>> boxes = _boxes(steps!, _numbers);
    assert(boxes.length == _numbers.length);
    try {
      run(steps);
    } on _ExitSub {
      // Done early.
    }
  }

  String _event = '';
  Map<Object, int> _numbers = <Object, int>{};

  /// The message boxes from top to bottom, also inside IF.
  static List<Map<String, Object?>> _boxes(List<Object?> steps,
      [Map<Object, int>? numbers]) {
    final List<Map<String, Object?>> found = <Map<String, Object?>>[];
    void walk(List<Object?> list) {
      for (final Object? step in list) {
        if (step is! Map) continue;
        if (step['name'] == 'INFOSCREEN' || step['name'] == 'CONFIRMSCREEN') {
          found.add(_map(step));
          numbers?[_Identity(step)] = found.length;
          continue;
        }
        walk(_list(step['body']));
        walk(_list(step['elseBody']));
      }
    }

    walk(steps);
    return found;
  }

  Object? value(Object? node) {
    final Object? result = smartEvaluate(node, this);
    return result is _Row ? result.row : result;
  }

  void run(List<Object?> steps) {
    for (final Object? step in steps) {
      if (step is Map) runStep(step);
    }
  }

  void _effect(String kind, Map<Object?, Object?> fields) {
    if (tap.effects.length < 50) {
      tap.effects.add(<Object?, Object?>{'Kind': kind, ...fields});
    }
  }

  List<(String, Object?)> _pairs(Map<Object?, Object?> step) =>
      <(String, Object?)>[
        for (final Object? field in _list(step['fields']))
          if (field is Map) ('${field['field']}', value(field['value'])),
      ];

  String _id(Map<Object?, Object?> step) {
    final List<Object?> values = _list(step['values']);
    return smartRowId(
        value(step['id'] ?? (values.isEmpty ? null : values.first)));
  }

  Object? _first(Map<Object?, Object?> step) {
    final List<Object?> values = _list(step['values']);
    return values.isEmpty ? null : value(values.first);
  }

  void _write(String object, String id, SmartRow? row) {
    tap.saves = true;
    (tap.rows[object] ??= <String, SmartRow?>{})[id] = row;
  }

  void _setPage(String part, String property, Object? given) {
    Map<String, Object?> child(Map<String, Object?> from, String name) {
      for (final String key in from.keys) {
        if (key.toLowerCase() == name.toLowerCase() && from[key] is Map) {
          return from[key] = _map(from[key]);
        }
      }
      return from[name] = <String, Object?>{};
    }

    void put(Map<String, Object?> into, String name, Object? value) {
      for (final String key in into.keys) {
        if (key.toLowerCase() == name.toLowerCase()) {
          into[key] = value;
          return;
        }
      }
      into[name] = value;
    }

    final Map<String, Object?> held = child(child(values, 'ThisPage'), part);
    if (property.isEmpty) {
      final String text = smartToText(given);
      put(held, 'Value', given);
      put(held, 'Text', text);
      put(held, 'Selected', <String, Object?>{
        'Id': text,
        'Name': text,
        'Text': text,
        'Value': given,
        'Field': '',
        'Criteria': '',
      });
    } else {
      put(held, property, given);
      put(values, property, given);
    }
  }

  bool _loopBody(List<Object?> body) {
    try {
      run(body);
      return false;
    } on _ExitLoop {
      return true;
    }
  }

  void runStep(Map<Object?, Object?> step) {
    // A tap must never hold the screen up.
    if (++_steps > 5000) throw const SmartNotHeld('a long action');
    for (final Object? guard in _list(step['guards'])) {
      if (guard is Map && !smartTruthy(value(guard['condition']))) return;
    }
    final String object = '${step['object'] ?? ''}';
    final String alias = '${step['alias'] ?? ''}';
    final List<Object?> body = _list(step['body']);
    switch (step['name']) {
      case 'ACTIONS':
        run(body);
      case 'IF':
        final bool yes =
            _list(step['values']).isEmpty || smartTruthy(_first(step));
        run(yes ? body : _list(step['elseBody']));
      case 'LET':
        final List<Object?> given = _list(step['values']);
        variables[object] =
            given.isEmpty ? null : smartEvaluate(given.first, this);
      case 'STATE' || 'VALUE':
        final Object? given = _first(step);
        if (step['name'] == 'STATE') variables[object] = given;
        _setPage(object, '', given);
        _effect('set-value', <Object?, Object?>{
          'Component': object,
          'Value': given,
        });
      case 'PROPERTY':
        final int dot = object.lastIndexOf('.');
        final Object? given = _first(step);
        final String part = dot > 0 ? object.substring(0, dot) : object;
        final String property = dot > 0 ? object.substring(dot + 1) : '';
        if (property.isNotEmpty) _setPage(part, property, given);
        _effect('set-property', <Object?, Object?>{
          'Component': part,
          'Property': property,
          'Value': given,
        });
      case 'PAGEVALUE':
        final List<String> parts = object.split('.');
        if (parts.length < 3) throw const SmartNotHeld('PAGEVALUE');
        _effect('page-value', <Object?, Object?>{
          'Page': parts[0],
          'Component': parts[1],
          'Property': parts.sublist(2).join('.'),
          'Value': _first(step),
        });
      case 'RUNONPAGE':
        final int dot = object.indexOf('.');
        _effect('run-on-page', <Object?, Object?>{
          'Page': dot > 0 ? object.substring(0, dot) : object,
          'Component': dot > 0 ? object.substring(dot + 1) : '',
          'Value': _first(step),
        });
      case 'EXITLOOP':
        throw const _ExitLoop();
      case 'EXITSUB':
        throw const _ExitSub();
      case 'SCREEN':
        _screen(step, object);
      case 'CLOSESCREEN':
        _effect('close-screen', <Object?, Object?>{'Mode': object});
      case 'INFOSCREEN' || 'CONFIRMSCREEN':
        _box(step);
      case 'GETRECORD':
        final List<SmartRow> rows = rowsOf(object, _pairs(step));
        variables[alias.isEmpty ? object : alias] =
            _Row(object, rows.isEmpty ? null : rows.first);
      case 'CREATERECORD':
        final int at = tap.made.length;
        final String id = at < _before.length && _before[at].$1 == object
            ? _before[at].$2
            : '$smartNewRowPrefix${++taps._made}';
        final SmartRow row = <String, Object?>{
          for (final (String, Object?) field in _pairs(step))
            field.$1: field.$2 is Map ? smartRowId(field.$2) : field.$2,
          'Id': id,
          'CreatedAt': DateTime.now().toUtc().toIso8601String(),
        };
        tap.made.add((object, id));
        _write(object, id, row);
        if (alias.isNotEmpty) variables[alias] = _Row(object, row);
      case 'UPDATERECORD':
        final String id = _id(step);
        final SmartRow? now = byId(object, id);
        if (now == null) throw SmartNotHeld('$object $id');
        final SmartRow row = <String, Object?>{
          ...now,
          for (final (String, Object?) field in _pairs(step))
            field.$1: field.$2 is Map ? smartRowId(field.$2) : field.$2,
        };
        // What the server worked out of the old values is old too.
        for (final String name
            in _map(taps.plan.objects[object]?['computed']).keys) {
          row.remove(name);
        }
        _write(object, id, row);
        if (alias.isNotEmpty) variables[alias] = _Row(object, row);
      case 'DELETERECORD':
        final String id = _id(step);
        if (id.isEmpty) throw const SmartNotHeld('nothing to delete');
        _write(object, id, null);
      case 'FOREACH':
        final List<Object?> items;
        if (step['source'] != null) {
          final Object? source = value(step['source']);
          items = _list(source);
        } else {
          final List<SmartRow> rows = rowsOf(object, _pairs(step));
          if (rows.length > 500) throw const SmartNotHeld('a long list');
          items = <Object?>[
            for (final SmartRow row in rows) _Row(object, row),
          ];
        }
        for (final Object? item in items) {
          if (alias.isNotEmpty) variables[alias] = item;
          if (_loopBody(body)) break;
        }
      case 'WHILE':
        for (int turn = 0; smartTruthy(_first(step)); turn++) {
          if (turn >= 1000) throw const SmartNotHeld('a long loop');
          if (_loopBody(body)) break;
        }
      case 'LOOP':
        final int times = smartToNumber(
                step['source'] != null ? value(step['source']) : _first(step))
            .truncate();
        if (times < 0 || times > 500) {
          throw const SmartNotHeld('a long loop');
        }
        for (int turn = 1; turn <= times; turn++) {
          variables[alias.isEmpty ? 'Loop' : alias] = <String, Object?>{
            'Index': turn,
          };
          if (_loopBody(body)) break;
        }
      case 'PRINT' ||
            'DEVICE' ||
            'FLOW' ||
            'PAIRDISPLAY' ||
            'PAIRGUEST' ||
            'LOCKSCREEN' ||
            'NAVIGATE' ||
            'FILTER':
        // After the save, as the server says.
        tap.saves = true;
      default:
        // Outside services, devices, sign-in, printing, waiting.
        throw SmartNotHeld('${step['name']} runs on the server');
    }
  }

  void _screen(Map<Object?, Object?> step, String object) {
    final Map<String, Object?> screen = _map(step['screen']);
    final String multiPage = '${screen['multiPage'] ?? ''}';
    final bool switchOnly =
        multiPage.isNotEmpty && screen['modeGiven'] == false;
    _effect('screen', <Object?, Object?>{
      'Page': '${screen['page'] ?? object}',
      'Mode': switchOnly ? '' : '${screen['mode'] ?? 'current'}',
      'RecordID': screen['record'] == null
          ? ''
          : smartRowId(value(screen['record'])),
      'Component': multiPage,
      'Tab': screen['tab'] == null ? '' : '${screen['tab']}',
      'Seconds': screen['seconds'] ?? 0,
    });
  }

  void _box(Map<Object?, Object?> step) {
    final bool confirm = step['name'] == 'CONFIRMSCREEN';
    final String name = '${_event}__box${_numbers[_Identity(step)]}';
    String next(String answer, String branch) =>
        _list(step[branch]).isEmpty ? '' : '${name}__$answer';
    final List<Object?> given = _list(step['values']);
    _effect(confirm ? 'confirm-screen' : 'info-screen', <Object?, Object?>{
      'Message': smartToText(
          value(step['message'] ?? (given.isEmpty ? null : given.first))),
      'Style': smartToText(value(step['style'])),
      'Size': smartToText(value(step['size'])),
      'Yes': next('yes', 'body'),
      'No': confirm ? next('no', 'elseBody') : '',
    });
  }
}

/// A row an action holds under a name; it knows its object.
class _Row {
  const _Row(this.object, this.row);
  final String object;
  final SmartRow? row;
}

class _Identity {
  const _Identity(this.value);
  final Object value;
  @override
  bool operator ==(Object other) =>
      other is _Identity && identical(other.value, value);
  @override
  int get hashCode => identityHashCode(value);
}
