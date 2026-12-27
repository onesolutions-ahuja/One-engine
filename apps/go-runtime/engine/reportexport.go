package engine

import (
	"archive/zip"
	"bytes"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// Report export, copying report-export.ts: Excel (.xlsx, numbers
// stay numbers) or CSV. The header row, every row, then a Total
// row for the columns that have totals.

type reportCell struct {
	text   string
	number float64
	isNum  bool
	blank  bool
}

func reportTable(result *ReportResult) [][]reportCell {
	header := make([]reportCell, len(result.Columns))
	for index, column := range result.Columns {
		header[index] = reportCell{text: column.Label}
	}
	table := [][]reportCell{header}
	for _, row := range result.Rows {
		cells := make([]reportCell, len(result.Columns))
		for index, column := range result.Columns {
			value := row[column.Key]
			if value == nil {
				cells[index] = reportCell{blank: true}
				continue
			}
			if column.Type == "number" {
				if number, ok := numberValue(value); ok && !math.IsNaN(number) && !math.IsInf(number, 0) {
					cells[index] = reportCell{number: number, isNum: true}
					continue
				}
				cells[index] = reportCell{text: jsString(value)}
				continue
			}
			if boolean, ok := value.(bool); ok {
				if boolean {
					cells[index] = reportCell{text: "Yes"}
				} else {
					cells[index] = reportCell{text: "No"}
				}
				continue
			}
			text := jsString(value)
			// A day is written as a day. (The main server writes "Sat Dec 19 2026 00:00:00 GMT+0000 …".)
			if column.Type == "date" && strings.HasSuffix(text, "T00:00:00.000Z") {
				text = text[:len("2006-01-02")]
			}
			cells[index] = reportCell{text: text}
		}
		table = append(table, cells)
	}
	hasTotals := false
	for _, column := range result.Columns {
		if _, ok := result.Totals[column.Key]; ok {
			hasTotals = true
		}
	}
	if !hasTotals {
		return table
	}
	totals := make([]reportCell, len(result.Columns))
	for index, column := range result.Columns {
		value, ok := result.Totals[column.Key]
		if ok && value != nil {
			if number, numeric := numberValue(value); numeric &&
				!math.IsNaN(number) && !math.IsInf(number, 0) {
				totals[index] = reportCell{number: number, isNum: true}
				continue
			}
		}
		if index == 0 {
			totals[index] = reportCell{text: "Total"}
		} else {
			totals[index] = reportCell{blank: true}
		}
	}
	return append(table, totals)
}

/* ---------------- CSV ---------------- */

var csvFormulaPattern = regexp.MustCompile("^[=+\\-@\t\r]")

// Text a spreadsheet would run as a formula is written as text
// (CSV injection), as in main.
func reportCSV(result *ReportResult) string {
	cell := func(value reportCell) string {
		if value.blank {
			return ""
		}
		if value.isNum {
			return formatJSNumber(value.number)
		}
		text := value.text
		if csvFormulaPattern.MatchString(text) {
			text = "'" + text
		}
		if strings.ContainsAny(text, ",\"\r\n") {
			return "\"" + strings.ReplaceAll(text, "\"", "\"\"") + "\""
		}
		return text
	}
	var builder strings.Builder
	builder.WriteString("\ufeff") // Excel opens the file as UTF-8.
	for _, row := range reportTable(result) {
		cells := make([]string, len(row))
		for index, value := range row {
			cells[index] = cell(value)
		}
		builder.WriteString(strings.Join(cells, ","))
		builder.WriteString("\r\n")
	}
	return builder.String()
}

/* ---------------- XLSX ---------------- */

var xmlControlPattern = regexp.MustCompile("[\x00-\x08\x0b\x0c\x0e-\x1f]")

func escapeReportXML(value string) string {
	value = xmlControlPattern.ReplaceAllString(value, "")
	replacer := strings.NewReplacer(
		"&", "&amp;", "<", "&lt;", ">", "&gt;", "\"", "&quot;")
	return replacer.Replace(value)
}

func reportColumnName(n int) string {
	name := ""
	for n++; n > 0; n = (n - 1) / 26 {
		name = string(rune('A'+(n-1)%26)) + name
	}
	return name
}

// Excel sheet names: at most 31 characters, none of : \ / ? * [ ].
func reportSheetName(name string) string {
	name = strings.TrimSpace(regexp.MustCompile(`[:\\/?*\[\]]`).ReplaceAllString(name, " "))
	if name == "" {
		name = "Report"
	}
	runes := []rune(name)
	if len(runes) > 31 {
		runes = runes[:31]
	}
	return string(runes)
}

func reportXLSX(result *ReportResult) ([]byte, error) {
	rows := reportTable(result)
	last := len(rows) - 1
	hasTotals := false
	for _, column := range result.Columns {
		if _, ok := result.Totals[column.Key]; ok {
			hasTotals = true
		}
	}
	var sheet strings.Builder
	for r, cells := range rows {
		style := ""
		if r == 0 || (hasTotals && r == last) {
			style = ` s="1"` // header and Total rows are bold
		}
		sheet.WriteString(`<row r="` + strconv.Itoa(r+1) + `">`)
		for c, value := range cells {
			if value.blank || (!value.isNum && value.text == "") {
				continue
			}
			ref := reportColumnName(c) + strconv.Itoa(r+1)
			if value.isNum {
				sheet.WriteString(`<c r="` + ref + `"` + style + `><v>` +
					formatJSNumber(value.number) + `</v></c>`)
			} else {
				sheet.WriteString(`<c r="` + ref + `"` + style +
					` t="inlineStr"><is><t xml:space="preserve">` +
					escapeReportXML(value.text) + `</t></is></c>`)
			}
		}
		sheet.WriteString(`</row>`)
	}
	const root = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
	var widths strings.Builder
	for index, column := range result.Columns {
		width := len([]rune(column.Label)) + 2
		if width < 10 {
			width = 10
		}
		if width > 48 {
			width = 48
		}
		fmt.Fprintf(&widths, `<col min="%d" max="%d" width="%d" customWidth="1"/>`,
			index+1, index+1, width)
	}
	cols := ""
	if widths.Len() > 0 {
		cols = "<cols>" + widths.String() + "</cols>"
	}
	label := result.Label
	if label == "" {
		label = result.Name
	}
	entries := []struct{ name, xml string }{
		{"[Content_Types].xml", root + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
			`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
			`<Default Extension="xml" ContentType="application/xml"/>` +
			`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
			`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
			`<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`},
		{"_rels/.rels", root + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
		{"xl/workbook.xml", root + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
			`<sheets><sheet name="` + escapeReportXML(reportSheetName(label)) +
			`" sheetId="1" r:id="rId1"/></sheets></workbook>`},
		{"xl/_rels/workbook.xml.rels", root + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
			`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`},
		{"xl/styles.xml", root + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
			`<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
			`<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
			`<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>` +
			`<cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`},
		{"xl/worksheets/sheet1.xml", root + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
			`<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
			cols + `<sheetData>` + sheet.String() + `</sheetData></worksheet>`},
	}
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for _, entry := range entries {
		file, err := writer.CreateHeader(&zip.FileHeader{
			Name: entry.name, Method: zip.Deflate,
		})
		if err != nil {
			return nil, err
		}
		if _, err := file.Write([]byte(entry.xml)); err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

var reportFileNamePattern = regexp.MustCompile(`[^\p{L}\p{N} ._-]+`)

// reportFileName copies reportFileName(): letters, digits, spaces,
// . _ - only, at most 80 characters.
func reportFileName(result *ReportResult, format string) string {
	base := result.Label
	if base == "" {
		base = result.Name
	}
	base = reportFileNamePattern.ReplaceAllString(base, " ")
	base = strings.Join(strings.Fields(base), " ")
	runes := []rune(base)
	if len(runes) > 80 {
		runes = runes[:80]
	}
	base = strings.TrimSpace(string(runes))
	if base == "" {
		base = "Report"
	}
	return base + "." + format
}

// jsString is JS String(value) for the scalar values reports hold.
func jsString(value Value) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		return strconv.FormatBool(typed)
	case float64:
		return formatJSNumber(typed)
	case float32:
		return formatJSNumber(float64(typed))
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	case int32:
		return strconv.FormatInt(int64(typed), 10)
	default:
		return fmt.Sprint(typed)
	}
}

// formatJSNumber is JS String(number): no trailing zeros, plain
// decimal between 1e-6 and 1e21, exponential outside.
func formatJSNumber(number float64) string {
	if number == 0 {
		return "0"
	}
	absolute := math.Abs(number)
	if absolute >= 1e21 || absolute < 1e-6 {
		text := strconv.FormatFloat(number, 'e', -1, 64)
		mantissa, exponent, found := strings.Cut(text, "e")
		if !found {
			return text
		}
		value, _ := strconv.Atoi(exponent)
		sign := "+"
		if value < 0 {
			sign = "-"
			value = -value
		}
		return mantissa + "e" + sign + strconv.Itoa(value)
	}
	return strconv.FormatFloat(number, 'f', -1, 64)
}
