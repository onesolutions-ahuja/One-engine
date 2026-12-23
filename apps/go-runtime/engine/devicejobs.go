package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Printers, cash drawers and paper (main ActionDevices.ts,
// cloudprnt-routes.ts, createTemplatePdf.ts). The server knows which
// Named Device a till uses and queues jobs for network printers; a device
// on a cable or Bluetooth is reached by the app itself.

var networkDeviceKey = regexp.MustCompile(`^[A-Za-z0-9_-]{24,64}$`)

type deviceRequest struct {
	// Values carry the page's device key: which till this is.
	Values  map[string]Value `json:"values"`
	Type    string           `json:"type"`
	Command string           `json:"command"`
	Text    string           `json:"text"`
	// Image: a receipt as PNG (base64), for network printers.
	Image string `json:"image"`
	// Find: only say which device it is.
	Find bool `json:"find"`
}

type deviceAnswer struct {
	Found      bool   `json:"found"`
	Queued     bool   `json:"queued"`
	Name       string `json:"name"`
	Connection string `json:"connection"`
	Address    string `json:"address"`
	Baud       int    `json:"baud"`
}

// pickDevice: the one attached to this till, else the default, else the
// only one.
func pickDevice(devices []Record, tillID string) Record {
	isDefault := func(device Record) bool { return truthy(device["IsDefault"]) }
	if tillID != "" {
		var own []Record
		for _, device := range devices {
			if recordIDText(device["AttachedTill"]) == tillID {
				own = append(own, device)
			}
		}
		for _, device := range own {
			if isDefault(device) {
				return device
			}
		}
		if len(own) > 0 {
			return own[0]
		}
	}
	for _, device := range devices {
		if isDefault(device) {
			return device
		}
	}
	if len(devices) == 1 {
		return devices[0]
	}
	return nil
}

func (core *engineCore) deviceOfType(ctx context.Context, session Session, kind, tillID string) (Record, error) {
	result, err := core.services.Data.Query(ctx, session, Query{
		Object: tillObject, AllFields: true, Limit: 100,
		Filter: &Filter{Operator: FilterAnd, Children: []*Filter{
			{Operator: FilterEqual, Field: "DeviceType", Value: kind},
			{Operator: FilterEqual, Field: "Active", Value: true},
		}},
	})
	if err != nil {
		return nil, err
	}
	return pickDevice(result.Records, tillID), nil
}

func (server *Server) handleDevice(writer http.ResponseWriter, request *http.Request, session Session) {
	if _, err := server.packageFor(request.Context(), session, request.PathValue("app")); err != nil {
		writeError(writer, err)
		return
	}
	var body deviceRequest
	if err := readLargeJSON(request, &body, 4<<20); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	answer, err := server.runDevice(request, session, body)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, answer)
}

func (server *Server) runDevice(request *http.Request, session Session, body deviceRequest) (deviceAnswer, error) {
	ctx := request.Context()
	refuse := func(message string) (deviceAnswer, error) {
		return deviceAnswer{}, &Error{Code: CodeValidation, Message: message}
	}
	kind := strings.TrimSpace(body.Type)
	command := strings.ToUpper(strings.TrimSpace(body.Command))
	if kind == "" {
		return refuse(`DEVICE needs a device type, for example "Receipt Printer"`)
	}
	if !body.Find {
		if command != "PRINT" && command != "OPEN" && command != "CUT" {
			return refuse("DEVICE command must be Print, Open or Cut")
		}
		if len([]rune(body.Text)) > 20000 {
			return refuse("DEVICE text is limited to 20,000 characters")
		}
	}
	values := server.fillPageValues(ctx, request, session, body.Values)
	till, _ := nestedValue(values, []string{"ThisPage", "Till", "Id"})
	device, err := server.core.deviceOfType(ctx, session, kind, toText(till))
	if err != nil {
		return deviceAnswer{}, err
	}
	if device == nil && kind == "Cash Drawer" {
		// It normally hangs off the receipt printer.
		if device, err = server.core.deviceOfType(ctx, session, "Receipt Printer", toText(till)); err != nil {
			return deviceAnswer{}, err
		}
	}
	if device == nil {
		if body.Find {
			return deviceAnswer{}, nil
		}
		return refuse("No " + kind + " for this till. In Setup → Named Devices attach one to this till, or make one the default.")
	}
	answer := deviceAnswer{Found: true, Name: toText(device["Name"]),
		Connection: toText(device["Connection"]), Address: toText(device["Address"]), Baud: 9600}
	if baud, err := strconv.Atoi(toText(device["BaudRate"])); err == nil && baud >= 1200 && baud <= 921600 {
		answer.Baud = baud
	}
	if body.Find || answer.Connection != "Network" {
		return answer, nil
	}
	if err := server.core.queueDeviceJob(ctx, session, toText(device["DeviceId"]), command, body.Text, body.Image); err != nil {
		return deviceAnswer{}, err
	}
	answer.Queued = true
	return answer, nil
}

// queueDeviceJob leaves a job for a network printer; the printer fetches
// it from the platform (Star CloudPRNT).
func (core *engineCore) queueDeviceJob(ctx context.Context, session Session, key, command, text, image string) error {
	if !networkDeviceKey.MatchString(key) {
		return &Error{Code: CodeValidation,
			Message: "This network device has no CloudPRNT key. Create one in Setup → Named Devices."}
	}
	content, media := "\n", "text/plain"
	if command == "PRINT" {
		content = text + "\n\n"
	}
	if image != "" {
		raw, err := base64.StdEncoding.DecodeString(image)
		if command != "PRINT" || err != nil || len(image) > 1_500_000 || !bytes.HasPrefix(raw, []byte("\x89PNG\r\n\x1a\n")) {
			return &Error{Code: CodeValidation, Message: "Receipt image must be a PNG under 1 MB"}
		}
		content, media = image, "image/png"
	}
	if !core.postgres() {
		return &Error{Code: CodeUnavailable, Message: "Network printers are not available"}
	}
	hash := sha256.Sum256([]byte(key))
	_, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_device_print_jobs (tenant_id, key_hash, content, media_type, drawer, created_by)
VALUES ($1, $2, $3, $4, $5, $6)`, session.tenantID, hex.EncodeToString(hash[:]), content, media, command == "OPEN", session.userID)
	return err
}

func readLargeJSON(request *http.Request, target any, limit int64) error {
	body, err := io.ReadAll(io.LimitReader(request.Body, limit+1))
	if err != nil {
		return err
	}
	if int64(len(body)) > limit {
		return &Error{Code: CodeValidation, Message: "The request is too large"}
	}
	return json.Unmarshal(body, target)
}

type paperRequest struct {
	Template string   `json:"template"`
	RecordID string   `json:"recordId"`
	Width    float64  `json:"width"`
	Height   float64  `json:"height"`
	Pages    []string `json:"pages"`
	// Heights of the pictures: a long receipt comes in pieces.
	Heights []float64 `json:"heights"`
}

// handlePaper saves a drawn print template as a PDF in the company's files
// (CREATEPDF) and answers its file id.
func (server *Server) handlePaper(writer http.ResponseWriter, request *http.Request, session Session) {
	if _, err := server.packageFor(request.Context(), session, request.PathValue("app")); err != nil {
		writeError(writer, err)
		return
	}
	var body paperRequest
	refuse := func(message string) {
		writeError(writer, &Error{Code: CodeValidation, Message: message})
	}
	if err := readLargeJSON(request, &body, 24<<20); err != nil {
		refuse("Invalid request body")
		return
	}
	// A print template of this app, by its saved type; nothing else.
	if _, err := server.core.savedPrintTemplate(session, body.Template); err != nil {
		writeError(writer, err)
		return
	}
	binary, err := imagesPDF(body.Width, body.Height, body.Pages, body.Heights)
	if err != nil {
		refuse(err.Error())
		return
	}
	fileID, err := server.core.storeMediaPDF(request.Context(), session, body.Template+"-"+body.RecordID+".pdf", binary)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"FileId": fileID})
}

// savedPrintTemplate finds a page saved as a print template in this
// company's packages.
func (core *engineCore) savedPrintTemplate(session Session, template string) (*uiPage, error) {
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != session.tenantID {
			continue
		}
		for index := range pkg.ui.Pages {
			if page := &pkg.ui.Pages[index]; page.APIName == template && page.PageType == "Print Template" {
				return page, nil
			}
		}
	}
	return nil, &Error{Code: CodeNotFound, Message: "Print Template " + template + " is not in this app"}
}

// imagesPDF puts drawn pages (PNG, base64) into one PDF at their designed
// size in CSS pixels. heights says how high each picture is; without it
// each is one page.
func imagesPDF(width, height float64, pages []string, heights []float64) ([]byte, error) {
	if len(pages) == 0 || len(pages) > 100 || width < 1 || height < 1 || width > 10000 || height > 40000 {
		return nil, &Error{Code: CodeValidation, Message: "Invalid print page dimensions"}
	}
	paper := &printPage{layoutMode: "free-canvas", canvasWidth: width, canvasHeight: height, canvasFill: "#ffffff"}
	elements := make([]printElement, 0, len(pages))
	top := 0.0
	for index, encoded := range pages {
		raw, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return nil, &Error{Code: CodeValidation, Message: "Invalid print page"}
		}
		paperImage := &printImage{contentType: "image/png", content: raw}
		if _, err := preparePDFImage(paperImage); err != nil {
			return nil, &Error{Code: CodeValidation, Message: "Invalid print page: " + err.Error()}
		}
		high := height
		if index < len(heights) && heights[index] >= 1 && heights[index] <= height {
			high = heights[index]
		}
		elements = append(elements, printElement{y: top, width: width, height: high,
			fontSize: 14, color: "#202124", background: "transparent", border: "transparent", weight: "400", align: "left",
			image: paperImage})
		top += high
	}
	return vectorPDF(paper, elements, int(math.Max(1, math.Ceil((top-0.5)/height)))), nil
}

// handleFlow runs a flow started by a button (FLOW). A flow with screens
// needs its own windows and is refused in words.
func (server *Server) handleFlow(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	name := request.PathValue("flow")
	if flow := pkg.flowByAPI(name); flow != nil && strings.Contains(strings.ToLower(flow.FlowType), "screen") {
		writeError(writer, &Error{Code: CodeUnavailable, Message: "Flow " + name + " has its own screens; this app cannot show them yet."})
		return
	}
	ctx, cancel := context.WithTimeout(withRequestCache(request.Context()), 60*time.Second)
	defer cancel()
	if _, err := server.services.Flows.RunFlow(ctx, session, name, nil); err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"done": true})
}
