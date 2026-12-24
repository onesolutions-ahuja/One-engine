package engine

import (
	"html"
	"regexp"
	"strings"
)

// Rich text as the main server keeps it (RichTextField.ts, which uses
// sanitize-html): only plain formatting tags, links to http, https and
// mailto, and pictures of this platform. Everything else loses its tag, and
// scripts and styles their content too. All text and every value is written
// again escaped, so nothing given is ever passed on as it came.

func wordSet(words string) map[string]bool {
	set := map[string]bool{}
	for _, word := range strings.Fields(words) {
		set[word] = true
	}
	return set
}

var (
	richTags = wordSet(`address article aside footer header h1 h2 h3 h4 h5 h6 hgroup main nav section blockquote dd div dl dt
 figcaption figure hr li menu ol p pre ul a abbr b bdi bdo br cite code data dfn em i kbd mark q rb rp rt rtc ruby s samp small
 span strong sub sup time u var wbr caption col colgroup table tbody td tfoot th thead tr img`)
	richAttributes  = map[string]map[string]bool{"a": wordSet("href name target"), "img": wordSet("src alt width height")}
	richLinkSchemes = wordSet("http https mailto")
	richEnded       = wordSet("img br hr area base basefont input link meta col")
	richNoText      = wordSet("script style textarea option xmp")
	// Tags that hold plain text up to their own end tag.
	richRaw  = wordSet("script style title textarea xmp iframe noembed noframes plaintext")
	richVoid = wordSet("area base basefont br col command embed frame hr img input isindex keygen link meta param source track wbr")
	// Opening the first closes an open second (Parser.js, openImpliesClose).
	richCloses = func() map[string]map[string]bool {
		form, headings, body := wordSet("input option optgroup select button datalist textarea"), wordSet("h1 h2 h3 h4 h5 h6 p"), wordSet("thead tbody")
		closes := map[string]map[string]bool{
			"tr": wordSet("tr th td"), "th": wordSet("th"), "td": wordSet("thead th td"), "body": wordSet("head link script"),
			"a": wordSet("a"), "li": wordSet("li"), "option": wordSet("option"), "optgroup": wordSet("optgroup option"),
			"dd": wordSet("dd dt"), "dt": wordSet("dd dt"), "rt": wordSet("rt rp"), "rp": wordSet("rt rp"), "tbody": body, "tfoot": body,
		}
		for name := range wordSet("h1 h2 h3 h4 h5 h6") {
			closes[name] = headings
		}
		for name := range wordSet("select input output button datalist textarea") {
			closes[name] = form
		}
		for name := range wordSet(`p address article aside blockquote details div dl fieldset figcaption figure footer form header hr main
 nav ol pre section table ul`) {
			closes[name] = wordSet("p")
		}
		return closes
	}()
	inlinePicture = regexp.MustCompile(`(?i)^/api/files/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/content$`)
	linkScheme    = regexp.MustCompile(`^([a-zA-Z][a-zA-Z0-9.\-+]*):`)
	linkBlanks    = regexp.MustCompile(`[\x00-\x20]+`)
	linkComment   = regexp.MustCompile(`(?s)<!--.*?-->`)
	richEscape    = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	richQuote     = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
)

type richAttribute struct{ name, value string }

type richFrame struct {
	tag     string
	start   int
	allowed bool
	source  string // a picture's address
}

type richWriter struct {
	out    strings.Builder
	open   []string    // every open tag, the newest last
	frames []richFrame // the tags being written or left out
	silent int         // > 0: inside a script, a style ...
}

func sanitizeRichText(text string) string {
	writer := &richWriter{}
	writer.read(text)
	for len(writer.open) > 0 {
		writer.pop()
	}
	return writer.out.String()
}

func isLetter(char byte) bool { return char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' }

func isSpaceByte(char byte) bool {
	return char == ' ' || char == '\t' || char == '\n' || char == '\r' || char == '\f'
}

func (writer *richWriter) read(text string) {
	for at := 0; at < len(text); {
		next := strings.IndexByte(text[at:], '<')
		if next < 0 {
			writer.text(html.UnescapeString(text[at:]))
			return
		}
		if next > 0 {
			writer.text(html.UnescapeString(text[at : at+next]))
			at += next
		}
		rest := text[at:]
		switch {
		case strings.HasPrefix(rest, "<!--"):
			end := strings.Index(rest[4:], "-->")
			if end < 0 {
				return
			}
			at += 4 + end + 3
		case len(rest) > 1 && (rest[1] == '!' || rest[1] == '?'):
			end := strings.IndexByte(rest, '>')
			if end < 0 {
				return
			}
			at += end + 1
		case len(rest) > 2 && rest[1] == '/' && isLetter(rest[2]):
			end := strings.IndexByte(rest, '>')
			if end < 0 {
				return
			}
			name := rest[2:end]
			if cut := strings.IndexFunc(name, func(char rune) bool { return char == '/' || char < 0x80 && isSpaceByte(byte(char)) }); cut >= 0 {
				name = name[:cut]
			}
			writer.close(tagName(name))
			at += end + 1
		case strings.HasPrefix(rest, "</>"):
			at += 3
		case len(rest) > 1 && isLetter(rest[1]):
			name, attributes, length := readTag(rest)
			if length < 0 { // never ended: only a bare name is kept, as text
				if at == 0 && !strings.ContainsAny(rest, " \t\n\r\f/") {
					writer.text(rest[1:])
				}
				return
			}
			at += length
			writer.start(name, attributes)
			if richRaw[name] && !richVoid[name] {
				content := text[at:]
				lower := asciiLower(content)
				end := strings.Index(lower, "</"+name)
				if end < 0 {
					end = len(content)
				}
				if content = content[:end]; name == "title" || name == "textarea" {
					content = html.UnescapeString(content)
				}
				if name == "iframe" && writer.silent == 0 {
					writer.out.WriteString(sanitizeRichText(content))
				} else {
					writer.text(content)
				}
				at += end
			}
		default:
			writer.text("<")
			at++
		}
	}
}

func asciiLower(text string) string {
	return strings.Map(func(char rune) rune {
		if char >= 'A' && char <= 'Z' {
			return char + 32
		}
		return char
	}, text)
}

func tagName(name string) string {
	if name = strings.ToLower(name); name == "image" {
		return "img"
	}
	return name
}

// readTag reads "<name a=b c='d'>": its length, or -1 when it never ends.
func readTag(text string) (string, []richAttribute, int) {
	at := 1
	for at < len(text) && !isSpaceByte(text[at]) && text[at] != '/' && text[at] != '>' {
		at++
	}
	name := tagName(text[1:at])
	var attributes []richAttribute
	seen := map[string]bool{}
	for {
		for at < len(text) && (isSpaceByte(text[at]) || text[at] == '/') {
			at++
		}
		if at >= len(text) {
			return "", nil, -1
		}
		if text[at] == '>' {
			return name, attributes, at + 1
		}
		start := at
		for at < len(text) && text[at] != '=' && text[at] != '/' && text[at] != '>' && !isSpaceByte(text[at]) || at == start {
			at++
		}
		attribute := richAttribute{name: strings.ToLower(text[start:at])}
		for at < len(text) && isSpaceByte(text[at]) {
			at++
		}
		if at < len(text) && text[at] == '=' {
			at++
			for at < len(text) && isSpaceByte(text[at]) {
				at++
			}
			if at >= len(text) {
				return "", nil, -1
			}
			if quote := text[at]; quote == '"' || quote == '\'' {
				end := strings.IndexByte(text[at+1:], quote)
				if end < 0 {
					return "", nil, -1
				}
				attribute.value = text[at+1 : at+1+end]
				at += end + 2
			} else {
				start = at
				for at < len(text) && !isSpaceByte(text[at]) && text[at] != '>' {
					at++
				}
				attribute.value = text[start:at]
			}
			attribute.value = html.UnescapeString(attribute.value)
		}
		if !seen[attribute.name] {
			seen[attribute.name] = true
			attributes = append(attributes, attribute)
		}
	}
}

func (writer *richWriter) text(text string) {
	if writer.silent == 0 {
		writer.out.WriteString(richEscape.Replace(text))
	}
}

func (writer *richWriter) start(name string, attributes []richAttribute) {
	for len(writer.open) > 0 && richCloses[name][writer.open[len(writer.open)-1]] {
		writer.pop()
	}
	writer.opened(name, attributes)
	if richVoid[name] {
		writer.closed(name)
	} else {
		writer.open = append(writer.open, name)
	}
}

func (writer *richWriter) close(name string) {
	if richVoid[name] {
		if name == "br" {
			writer.opened("br", nil)
			writer.closed("br")
		}
		return
	}
	for index := len(writer.open) - 1; index >= 0; index-- {
		if writer.open[index] == name {
			for len(writer.open) > index {
				writer.pop()
			}
			return
		}
	}
	if name == "p" { // "</p>" alone is an empty paragraph
		writer.start("p", nil)
		writer.pop()
	}
}

func (writer *richWriter) pop() {
	name := writer.open[len(writer.open)-1]
	writer.open = writer.open[:len(writer.open)-1]
	writer.closed(name)
}

func (writer *richWriter) opened(name string, attributes []richAttribute) {
	if writer.silent > 0 {
		writer.silent++
		return
	}
	frame := richFrame{tag: name, start: writer.out.Len(), allowed: richTags[name]}
	if !frame.allowed && richNoText[name] {
		writer.silent = 1
	}
	if frame.allowed {
		writer.out.WriteString("<" + name)
		for _, attribute := range attributes {
			if name == "img" && attribute.name == "src" {
				frame.source = attribute.value
			}
			if !richAttributes[name][attribute.name] || attribute.value == "" && attribute.name != "alt" ||
				(attribute.name == "href" || attribute.name == "src") && !safeLink(name, attribute.value) {
				continue
			}
			writer.out.WriteString(" " + attribute.name + `="` + richQuote.Replace(attribute.value) + `"`)
		}
		if richEnded[name] {
			writer.out.WriteString(" />")
		} else {
			writer.out.WriteString(">")
		}
	}
	writer.frames = append(writer.frames, frame)
}

func (writer *richWriter) closed(name string) {
	if writer.silent > 0 {
		if writer.silent--; writer.silent > 0 {
			return
		}
	}
	last := len(writer.frames) - 1
	if last < 0 || writer.frames[last].tag != name {
		return
	}
	frame := writer.frames[last]
	writer.frames = writer.frames[:last]
	switch {
	case !frame.allowed:
	case name == "img" && !inlinePicture.MatchString(frame.source):
		kept := writer.out.String()[:frame.start]
		writer.out.Reset()
		writer.out.WriteString(kept)
	case !richEnded[name]:
		writer.out.WriteString("</" + name + ">")
	}
}

func safeLink(tag, address string) bool {
	address = linkBlanks.ReplaceAllString(address, "")
	for linkComment.MatchString(address) {
		address = linkComment.ReplaceAllString(address, "")
	}
	match := linkScheme.FindStringSubmatch(address)
	if match == nil {
		return len(address) < 2 || !strings.ContainsAny(address[:1], `/\`) || !strings.ContainsAny(address[1:2], `/\`)
	}
	return tag == "a" && richLinkSchemes[strings.ToLower(match[1])]
}
