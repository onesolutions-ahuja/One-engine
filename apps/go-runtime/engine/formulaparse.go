package engine

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
)

// Text formula parser for expressions stored in platform SQL
// (formula fields, formula defaults, validation rules). It produces
// the same exprNode tree the converted-package evaluator runs, so
// there is one evaluator and one set of value rules.
//
// Grammar, copying the main runtime's formula syntax:
//   - literals: numbers, 'text' or "text", TRUE, FALSE, NULL
//   - references: $Record.Field, $Record.Relationship.Field,
//     $User.Field, bare Field names (record fields)
//   - calls: NAME(arg, ...) with the runtime's function names
//   - operators by precedence: OR, AND, comparison (= <> != < <= >
//     >=), & concat, + -, * / %, ^ (left-assoc, as the runtime),
//     unary - and NOT, parentheses

type formulaParser struct {
	text string
	pos  int
}

var formulaParseCache sync.Map // expression -> *exprNode or error string

func parseFormula(expression string) (*exprNode, error) {
	if cached, ok := formulaParseCache.Load(expression); ok {
		switch value := cached.(type) {
		case *exprNode:
			return value, nil
		case string:
			return nil, fmt.Errorf("%s", value)
		}
	}
	parser := &formulaParser{text: expression}
	node, err := parser.parseOr()
	if err == nil {
		parser.skipSpace()
		if parser.pos < len(parser.text) {
			err = fmt.Errorf("unexpected %q in formula %q", parser.text[parser.pos:], expression)
		}
	}
	if err != nil {
		formulaParseCache.Store(expression, err.Error())
		return nil, err
	}
	formulaParseCache.Store(expression, node)
	return node, nil
}

func (parser *formulaParser) skipSpace() {
	for parser.pos < len(parser.text) {
		char := parser.text[parser.pos]
		if char != ' ' && char != '\t' && char != '\n' && char != '\r' {
			return
		}
		parser.pos++
	}
}

func (parser *formulaParser) peek() byte {
	parser.skipSpace()
	if parser.pos >= len(parser.text) {
		return 0
	}
	return parser.text[parser.pos]
}

// matchWord consumes a case-insensitive keyword not followed by a
// name character, so ANDY is a field name, not AND.
func (parser *formulaParser) matchWord(word string) bool {
	parser.skipSpace()
	rest := parser.text[parser.pos:]
	if len(rest) < len(word) || !strings.EqualFold(rest[:len(word)], word) {
		return false
	}
	if len(rest) > len(word) && isNameChar(rest[len(word)]) {
		return false
	}
	parser.pos += len(word)
	return true
}

func (parser *formulaParser) matchOperator(operators ...string) string {
	parser.skipSpace()
	for _, operator := range operators {
		if strings.HasPrefix(parser.text[parser.pos:], operator) {
			parser.pos += len(operator)
			return operator
		}
	}
	return ""
}

func isNameChar(char byte) bool {
	return char == '_' || char >= '0' && char <= '9' ||
		char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z'
}

func (parser *formulaParser) parseOr() (*exprNode, error) {
	left, err := parser.parseAnd()
	if err != nil {
		return nil, err
	}
	for parser.matchWord("OR") {
		right, err := parser.parseAnd()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: "OR", Left: left, Right: right}
	}
	return left, nil
}

func (parser *formulaParser) parseAnd() (*exprNode, error) {
	left, err := parser.parseComparison()
	if err != nil {
		return nil, err
	}
	for parser.matchWord("AND") {
		right, err := parser.parseComparison()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: "AND", Left: left, Right: right}
	}
	return left, nil
}

func (parser *formulaParser) parseComparison() (*exprNode, error) {
	left, err := parser.parseConcat()
	if err != nil {
		return nil, err
	}
	for {
		operator := parser.matchOperator("<>", "!=", "<=", ">=", "=", "<", ">")
		if operator == "" {
			return left, nil
		}
		right, err := parser.parseConcat()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: operator, Left: left, Right: right}
	}
}

func (parser *formulaParser) parseConcat() (*exprNode, error) {
	left, err := parser.parseAdditive()
	if err != nil {
		return nil, err
	}
	for parser.matchOperator("&") != "" {
		right, err := parser.parseAdditive()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: "&", Left: left, Right: right}
	}
	return left, nil
}

func (parser *formulaParser) parseAdditive() (*exprNode, error) {
	left, err := parser.parseMultiplicative()
	if err != nil {
		return nil, err
	}
	for {
		operator := parser.matchOperator("+", "-")
		if operator == "" {
			return left, nil
		}
		right, err := parser.parseMultiplicative()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: operator, Left: left, Right: right}
	}
}

func (parser *formulaParser) parseMultiplicative() (*exprNode, error) {
	left, err := parser.parsePower()
	if err != nil {
		return nil, err
	}
	for {
		operator := parser.matchOperator("*", "/", "%")
		if operator == "" {
			return left, nil
		}
		right, err := parser.parsePower()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: operator, Left: left, Right: right}
	}
}

// parsePower is left-associative: 2^3^2 = 64, as the runtime.
func (parser *formulaParser) parsePower() (*exprNode, error) {
	left, err := parser.parseUnary()
	if err != nil {
		return nil, err
	}
	for parser.matchOperator("^") != "" {
		right, err := parser.parseUnary()
		if err != nil {
			return nil, err
		}
		left = &exprNode{Kind: "binary", Operator: "^", Left: left, Right: right}
	}
	return left, nil
}

func (parser *formulaParser) parseUnary() (*exprNode, error) {
	if parser.matchWord("NOT") {
		operand, err := parser.parseUnary()
		if err != nil {
			return nil, err
		}
		return &exprNode{Kind: "unary", Operator: "NOT", Operand: operand}, nil
	}
	if operator := parser.matchOperator("-", "+"); operator != "" {
		operand, err := parser.parseUnary()
		if err != nil {
			return nil, err
		}
		return &exprNode{Kind: "unary", Operator: operator, Operand: operand}, nil
	}
	return parser.parsePrimary()
}

func (parser *formulaParser) parseName() string {
	parser.skipSpace()
	start := parser.pos
	for parser.pos < len(parser.text) && isNameChar(parser.text[parser.pos]) {
		parser.pos++
	}
	return parser.text[start:parser.pos]
}

func (parser *formulaParser) parsePrimary() (*exprNode, error) {
	char := parser.peek()
	// @Object.Field and Object.Field are the same reference.
	if char == '@' {
		parser.pos++
		char = parser.peek()
	}
	switch {
	case char == 0:
		return nil, fmt.Errorf("unexpected end of formula %q", parser.text)
	case char == '(':
		parser.pos++
		node, err := parser.parseOr()
		if err != nil {
			return nil, err
		}
		if parser.peek() != ')' {
			return nil, fmt.Errorf("missing ) in formula %q", parser.text)
		}
		parser.pos++
		return node, nil
	case char == '\'' || char == '"':
		return parser.parseString(char)
	case char >= '0' && char <= '9' || char == '.' && parser.pos+1 < len(parser.text) &&
		parser.text[parser.pos+1] >= '0' && parser.text[parser.pos+1] <= '9':
		return parser.parseNumber()
	case char == '$':
		parser.pos++
		scope := parser.parseName()
		path := parser.parsePath()
		switch {
		case strings.EqualFold(scope, "Record"):
			return &exprNode{Kind: "reference", Scope: "record", Path: path,
				Raw: "$Record." + strings.Join(path, ".")}, nil
		case strings.EqualFold(scope, "User"):
			return &exprNode{Kind: "reference", Scope: "ThisTenant",
				Path: append([]string{"User"}, path...),
				Raw:  "$User." + strings.Join(path, ".")}, nil
		default:
			return nil, fmt.Errorf("unknown formula reference $%s", scope)
		}
	case isNameChar(char) && !(char >= '0' && char <= '9'):
		name := parser.parseName()
		if parser.peek() == '(' {
			parser.pos++
			var args []*exprNode
			if parser.peek() != ')' {
				for {
					arg, err := parser.parseOr()
					if err != nil {
						return nil, err
					}
					args = append(args, arg)
					if parser.peek() != ',' {
						break
					}
					parser.pos++
				}
			}
			if parser.peek() != ')' {
				return nil, fmt.Errorf("missing ) after %s( in formula %q", name, parser.text)
			}
			parser.pos++
			return &exprNode{Kind: "call", Name: strings.ToUpper(name), Args: args}, nil
		}
		switch strings.ToUpper(name) {
		case "TRUE":
			return &exprNode{Kind: "literal", Value: true}, nil
		case "FALSE":
			return &exprNode{Kind: "literal", Value: false}, nil
		case "NULL":
			return &exprNode{Kind: "literal", Value: nil}, nil
		}
		// Bare name, possibly a dotted relationship path: a record field.
		path := append([]string{name}, parser.parsePath()...)
		return &exprNode{Kind: "reference", Scope: "record", Path: path,
			Raw: strings.Join(path, ".")}, nil
	default:
		return nil, fmt.Errorf("unexpected %q in formula %q", string(char), parser.text)
	}
}

// parsePath reads .Segment.Segment after a reference head.
func (parser *formulaParser) parsePath() []string {
	var path []string
	for parser.peek() == '.' {
		save := parser.pos
		parser.pos++
		segment := parser.parseName()
		if segment == "" {
			parser.pos = save
			break
		}
		path = append(path, segment)
	}
	return path
}

func (parser *formulaParser) parseString(quote byte) (*exprNode, error) {
	parser.pos++ // opening quote
	var text strings.Builder
	for parser.pos < len(parser.text) {
		char := parser.text[parser.pos]
		if char == quote {
			// Doubled quote is an escaped quote, as in SQL text.
			if parser.pos+1 < len(parser.text) && parser.text[parser.pos+1] == quote {
				text.WriteByte(quote)
				parser.pos += 2
				continue
			}
			parser.pos++
			return &exprNode{Kind: "literal", Value: text.String()}, nil
		}
		if char == '\\' && parser.pos+1 < len(parser.text) {
			parser.pos++
			switch parser.text[parser.pos] {
			case 'n':
				text.WriteByte('\n')
			case 't':
				text.WriteByte('\t')
			default:
				text.WriteByte(parser.text[parser.pos])
			}
			parser.pos++
			continue
		}
		text.WriteByte(char)
		parser.pos++
	}
	return nil, fmt.Errorf("unterminated text in formula %q", parser.text)
}

func (parser *formulaParser) parseNumber() (*exprNode, error) {
	start := parser.pos
	seenDot := false
	for parser.pos < len(parser.text) {
		char := parser.text[parser.pos]
		if char == '.' && !seenDot {
			// A dot followed by a name is a path, not a decimal point.
			if parser.pos+1 < len(parser.text) && isNameChar(parser.text[parser.pos+1]) &&
				!(parser.text[parser.pos+1] >= '0' && parser.text[parser.pos+1] <= '9') {
				break
			}
			seenDot = true
			parser.pos++
			continue
		}
		if char < '0' || char > '9' {
			break
		}
		parser.pos++
	}
	// Exponent.
	if parser.pos < len(parser.text) && (parser.text[parser.pos] == 'e' || parser.text[parser.pos] == 'E') {
		save := parser.pos
		parser.pos++
		if parser.pos < len(parser.text) && (parser.text[parser.pos] == '+' || parser.text[parser.pos] == '-') {
			parser.pos++
		}
		if parser.pos < len(parser.text) && parser.text[parser.pos] >= '0' && parser.text[parser.pos] <= '9' {
			for parser.pos < len(parser.text) && parser.text[parser.pos] >= '0' && parser.text[parser.pos] <= '9' {
				parser.pos++
			}
		} else {
			parser.pos = save
		}
	}
	number, err := strconv.ParseFloat(parser.text[start:parser.pos], 64)
	if err != nil {
		return nil, fmt.Errorf("invalid number in formula %q", parser.text)
	}
	return &exprNode{Kind: "literal", Value: number}, nil
}

// recordReferences lists the record-field paths an expression reads,
// first segment first: [Price], [Account Name] for a lookup hop.
func recordReferences(node *exprNode, into *[][]string) {
	if node == nil {
		return
	}
	if node.Kind == "reference" && node.Scope == "record" && len(node.Path) > 0 {
		*into = append(*into, node.Path)
	}
	recordReferences(node.Left, into)
	recordReferences(node.Right, into)
	recordReferences(node.Operand, into)
	for _, arg := range node.Args {
		recordReferences(arg, into)
	}
}
