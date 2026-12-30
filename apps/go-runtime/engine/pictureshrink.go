package engine

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
	"log"
	"math"
	"sync"
)

// The till's own copy of media-shrink.ts: a new picture is made smaller before
// it is kept, with no difference the eye can see. Change both together.
//
// Go can write JPEG and PNG only, and JPEG only with half the colour detail,
// so WebP pictures and JPEGs with full colour detail are kept as they came.

const (
	pictureLongestSide = 2560
	pictureSmallest    = 50 * 1024
)

// One picture at a time: a big one takes a lot of a till's memory.
var pictureShrinking sync.Mutex

// shrinkPicture answers the picture itself when it cannot be made smaller.
// The picture must have passed checkPicture.
func shrinkPicture(contentType string, content []byte) (result []byte) {
	if len(content) < pictureSmallest || contentType != "image/jpeg" && contentType != "image/png" {
		return content
	}
	pictureShrinking.Lock()
	defer pictureShrinking.Unlock()
	defer func() {
		if problem := recover(); problem != nil {
			log.Printf("picture kept as it came: %v", problem)
			result = content
		}
	}()
	var small []byte
	enough := len(content)
	if contentType == "image/jpeg" {
		var resized bool
		if small, resized = shrinkJPEG(content); !resized {
			enough = enough * 9 / 10 // each saving costs a trace of quality
		}
	} else {
		small = shrinkPNG(content)
	}
	if len(small) == 0 || len(small) >= enough {
		return content
	}
	return small
}

// pictureFit: the size to keep, never larger than it is.
func pictureFit(width, height int) (int, int) {
	longest := max(width, height)
	if longest <= pictureLongestSide {
		return width, height
	}
	fit := func(side int) int {
		return max(1, int(math.Round(float64(side)*pictureLongestSide/float64(longest))))
	}
	return fit(width), fit(height)
}

func shrinkJPEG(content []byte) ([]byte, bool) {
	turn, colours := jpegNotes(content)
	picture, err := jpeg.Decode(bytes.NewReader(content))
	if err != nil {
		return nil, false
	}
	width, height := picture.Bounds().Dx(), picture.Bounds().Dy()
	wide, high := pictureFit(width, height)
	var out image.Image
	switch from := picture.(type) {
	case *image.Gray:
		plane, w, h := turnPlane(scalePlane(from.Pix, from.Stride, width, height, wide, high), wide, high, turn)
		out = &image.Gray{Pix: plane, Stride: w, Rect: image.Rect(0, 0, w, h)}
	case *image.YCbCr:
		if from.SubsampleRatio == image.YCbCrSubsampleRatio444 {
			return nil, false
		}
		colourWidth := from.CStride
		switch from.SubsampleRatio {
		case image.YCbCrSubsampleRatio422, image.YCbCrSubsampleRatio420:
			colourWidth = (width + 1) / 2
		case image.YCbCrSubsampleRatio440:
			colourWidth = width
		default:
			return nil, false
		}
		colourHeight := height
		if from.SubsampleRatio != image.YCbCrSubsampleRatio422 {
			colourHeight = (height + 1) / 2
		}
		halfWide, halfHigh := (wide+1)/2, (high+1)/2
		light, w, h := turnPlane(scalePlane(from.Y, from.YStride, width, height, wide, high), wide, high, turn)
		blue, half, _ := turnPlane(scalePlane(from.Cb, from.CStride, colourWidth, colourHeight, halfWide, halfHigh), halfWide, halfHigh, turn)
		red, _, _ := turnPlane(scalePlane(from.Cr, from.CStride, colourWidth, colourHeight, halfWide, halfHigh), halfWide, halfHigh, turn)
		out = &image.YCbCr{Y: light, Cb: blue, Cr: red, YStride: w, CStride: half,
			SubsampleRatio: image.YCbCrSubsampleRatio420, Rect: image.Rect(0, 0, w, h)}
	default:
		return nil, false
	}
	var written bytes.Buffer
	if err := jpeg.Encode(&written, out, &jpeg.Options{Quality: 90}); err != nil {
		return nil, false
	}
	// The colour profile goes back in, or the colours would shift.
	small := append([]byte{}, written.Bytes()[:2]...)
	small = append(small, colours...)
	return append(small, written.Bytes()[2:]...), wide != width || high != height
}

func shrinkPNG(content []byte) []byte {
	if len(content) < 33 || content[24] > 8 {
		return nil
	}
	var colours []byte
	for at := 8; at+12 <= len(content); {
		size := int(binary.BigEndian.Uint32(content[at:]))
		if size > len(content)-at-12 {
			return nil
		}
		switch string(content[at+4 : at+8]) {
		case "acTL": // it moves
			return nil
		case "iCCP", "sRGB", "gAMA", "cHRM":
			colours = append(colours, content[at:at+12+size]...)
		case "eXIf": // it may ask to be turned
			return nil
		}
		at += 12 + size
	}
	if gray := content[25]&2 == 0; gray && bytes.Contains(colours, []byte("iCCP")) {
		return nil // written back in colour, where a grey profile does not belong
	}
	picture, err := png.Decode(bytes.NewReader(content))
	if err != nil {
		return nil
	}
	width, height := picture.Bounds().Dx(), picture.Bounds().Dy()
	if wide, high := pictureFit(width, height); wide != width || high != height {
		line := image.NewNRGBA(image.Rect(0, 0, width, 1))
		pix := scalePicture(width, height, wide, high, 4, func(y int, row []float32) {
			draw.Draw(line, line.Rect, picture, image.Pt(picture.Bounds().Min.X, picture.Bounds().Min.Y+y), draw.Src)
			for at := 0; at < len(row); at += 4 {
				alpha := float32(line.Pix[at+3])
				row[at] = float32(line.Pix[at]) * alpha / 255
				row[at+1] = float32(line.Pix[at+1]) * alpha / 255
				row[at+2] = float32(line.Pix[at+2]) * alpha / 255
				row[at+3] = alpha
			}
		}, func(row []float32) {
			for at := 0; at < len(row); at += 4 {
				if alpha := min(row[at+3], 255); alpha > 0 {
					row[at] *= 255 / alpha
					row[at+1] *= 255 / alpha
					row[at+2] *= 255 / alpha
				}
			}
		})
		picture = &image.NRGBA{Pix: pix, Stride: wide * 4, Rect: image.Rect(0, 0, wide, high)}
	}
	var written bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestCompression}).Encode(&written, picture); err != nil {
		return nil
	}
	const header = 33 // the signature and IHDR
	small := append([]byte{}, written.Bytes()[:header]...)
	small = append(small, colours...)
	return append(small, written.Bytes()[header:]...)
}

// jpegNotes: how the camera was held (EXIF, 1 to 8) and the colour profile's own segments.
func jpegNotes(content []byte) (turn int, colours []byte) {
	turn = 1
	for at := 2; at+4 <= len(content) && content[at] == 0xff; {
		marker, size := content[at+1], int(binary.BigEndian.Uint16(content[at+2:]))
		if marker == 0xff {
			at++
			continue
		}
		if marker == 0xda || size < 2 || at+2+size > len(content) {
			break
		}
		segment := content[at+4 : at+2+size]
		if marker == 0xe1 && bytes.HasPrefix(segment, []byte("Exif\x00\x00")) {
			turn = exifTurn(segment[6:])
		}
		if marker == 0xe2 && bytes.HasPrefix(segment, []byte("ICC_PROFILE\x00")) {
			colours = append(colours, content[at:at+2+size]...)
		}
		at += 2 + size
	}
	return turn, colours
}

func exifTurn(notes []byte) int {
	if len(notes) < 8 {
		return 1
	}
	var order binary.ByteOrder = binary.LittleEndian
	if notes[0] == 'M' {
		order = binary.BigEndian
	}
	at := int64(order.Uint32(notes[4:]))
	if at+2 > int64(len(notes)) {
		return 1
	}
	for left := order.Uint16(notes[at:]); left > 0; left-- {
		entry := at + 2 + int64(left-1)*12
		if entry+12 <= int64(len(notes)) && order.Uint16(notes[entry:]) == 0x0112 {
			if turn := int(order.Uint16(notes[entry+8:])); turn >= 1 && turn <= 8 {
				return turn
			}
		}
	}
	return 1
}

// turnPlane puts the picture upright, as the EXIF number says.
func turnPlane(pix []byte, width, height, turn int) ([]byte, int, int) {
	if turn == 1 {
		return pix, width, height
	}
	wide, high := width, height
	if turn >= 5 {
		wide, high = height, width
	}
	out := make([]byte, len(pix))
	for y := range height {
		for x := range width {
			toX, toY := x, y
			switch turn {
			case 2:
				toX = width - 1 - x
			case 3:
				toX, toY = width-1-x, height-1-y
			case 4:
				toY = height - 1 - y
			case 5:
				toX, toY = y, x
			case 6:
				toX, toY = height-1-y, x
			case 7:
				toX, toY = height-1-y, width-1-x
			case 8:
				toX, toY = y, width-1-x
			}
			out[toY*wide+toX] = pix[y*width+x]
		}
	}
	return out, wide, high
}

func scalePlane(pix []byte, stride, width, height, wide, high int) []byte {
	return scalePicture(width, height, wide, high, 1, func(y int, row []float32) {
		for x := range row {
			row[x] = float32(pix[y*stride+x])
		}
	}, nil)
}

type pictureWeights struct {
	from   int
	weight []float32
}

// scaleWeights: which old pixels make each new one (Catmull-Rom, widened when shrinking).
func scaleWeights(from, to int) []pictureWeights {
	step := float64(from) / float64(to)
	wider := max(step, 1)
	all := make([]pictureWeights, to)
	for at := range all {
		centre := (float64(at)+0.5)*step - 0.5
		first, last := max(0, int(math.Ceil(centre-2*wider))), min(from-1, int(math.Floor(centre+2*wider)))
		weight, sum := make([]float32, last-first+1), 0.0
		for old := first; old <= last; old++ {
			away, value := math.Abs(float64(old)-centre)/wider, 0.0
			if away < 1 {
				value = 1.5*away*away*away - 2.5*away*away + 1
			} else if away < 2 {
				value = -0.5*away*away*away + 2.5*away*away - 4*away + 2
			}
			weight[old-first] = float32(value)
			sum += value
		}
		for index := range weight {
			weight[index] /= float32(sum)
		}
		all[at] = pictureWeights{first, weight}
	}
	return all
}

// scalePicture reads the old picture line by line, so only a few lines are held as numbers.
func scalePicture(width, height, wide, high, channels int, read func(y int, row []float32), finish func(row []float32)) []byte {
	across, down := scaleWeights(width, wide), scaleWeights(height, high)
	out := make([]byte, wide*high*channels)
	old, line := make([]float32, width*channels), make([]float32, wide*channels)
	open := map[int][]float32{}
	var spare [][]float32
	next := 0 // the first new line that is not written yet
	for y := range height {
		read(y, old)
		for x, part := range across {
			for channel := range channels {
				sum, at := float32(0), part.from*channels+channel
				for _, weight := range part.weight {
					sum += weight * old[at]
					at += channels
				}
				line[x*channels+channel] = sum
			}
		}
		for to := next; to < high && down[to].from <= y; to++ {
			index := y - down[to].from
			if index >= len(down[to].weight) {
				continue
			}
			sums := open[to]
			if sums == nil {
				if len(spare) > 0 {
					sums, spare = spare[len(spare)-1], spare[:len(spare)-1]
					clear(sums)
				} else {
					sums = make([]float32, len(line))
				}
				open[to] = sums
			}
			for at, value := range line {
				sums[at] += value * down[to].weight[index]
			}
		}
		for next < high && down[next].from+len(down[next].weight)-1 <= y {
			sums := open[next]
			if finish != nil {
				finish(sums)
			}
			for at, value := range sums {
				out[next*len(line)+at] = byte(max(0, min(255, value+0.5)))
			}
			delete(open, next)
			spare = append(spare, sums)
			next++
		}
	}
	return out
}
