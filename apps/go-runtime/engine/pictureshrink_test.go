package engine

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"math/rand"
	"testing"
)

// photo: soft colours with a little noise, red at the top left.
func photo(width, height int) *image.RGBA {
	picture := image.NewRGBA(image.Rect(0, 0, width, height))
	noise := rand.New(rand.NewSource(1))
	for y := range height {
		for x := range width {
			shade := uint8(noise.Intn(12))
			paint := color.RGBA{uint8(200*x/width) + shade, uint8(200*y/height) + shade, 120 + shade, 255}
			if x < width/4 && y < height/4 {
				paint = color.RGBA{230, 20, 20, 255}
			}
			picture.SetRGBA(x, y, paint)
		}
	}
	return picture
}

func jpegOf(t *testing.T, picture image.Image, quality, turn int, profile string) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := jpeg.Encode(&out, picture, &jpeg.Options{Quality: quality}); err != nil {
		t.Fatal(err)
	}
	segment := func(marker byte, body []byte) []byte {
		return append(binary.BigEndian.AppendUint16([]byte{0xff, marker}, uint16(len(body)+2)), body...)
	}
	notes := append([]byte("Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00"), byte(turn), 0, 0, 0, 0, 0, 0)
	made := append([]byte{0xff, 0xd8}, segment(0xe1, notes)...)
	if profile != "" {
		made = append(made, segment(0xe2, []byte("ICC_PROFILE\x00\x01\x01"+profile))...)
	}
	return append(made, out.Bytes()[2:]...)
}

func isRed(picture image.Image, x, y int) bool {
	red, green, blue, _ := picture.At(x, y).RGBA()
	return red>>8 > 180 && green>>8 < 70 && blue>>8 < 70
}

func TestShrinkPictureJPEG(t *testing.T) {
	picture := photo(3000, 2000)
	corner := map[int][2]int{1: {0, 0}, 2: {1, 0}, 3: {1, 1}, 4: {0, 1}, 5: {0, 0}, 6: {1, 0}, 7: {1, 1}, 8: {0, 1}}
	for turn := 1; turn <= 8; turn++ {
		from := jpegOf(t, picture, 95, turn, "my colours")
		small := shrinkPicture("image/jpeg", from)
		if len(small) >= len(from) {
			t.Fatalf("turn %d: %d became %d", turn, len(from), len(small))
		}
		if err := checkPicture("image/jpeg", small); err != nil {
			t.Fatal(err)
		}
		got, err := jpeg.Decode(bytes.NewReader(small))
		if err != nil {
			t.Fatal(err)
		}
		wide, high := 2560, 1707
		if turn >= 5 {
			wide, high = high, wide
		}
		if got.Bounds().Dx() != wide || got.Bounds().Dy() != high {
			t.Fatalf("turn %d: size %v", turn, got.Bounds())
		}
		for x := range 2 {
			for y := range 2 {
				red := isRed(got, 100+x*(wide-200), 100+y*(high-200))
				if red != (corner[turn] == [2]int{x, y}) {
					t.Fatalf("turn %d: the red corner is wrong at %d %d", turn, x, y)
				}
			}
		}
		if left, colours := jpegNotes(small); left != 1 || !bytes.Contains(colours, []byte("my colours")) {
			t.Fatalf("turn %d: notes %d %q", turn, left, colours)
		}
		if again := shrinkPicture("image/jpeg", small); !bytes.Equal(again, small) {
			t.Fatal("a picture already made smaller must stay as it is")
		}
	}
	// Not larger than allowed: the size stays, and a small one is never enlarged.
	from := jpegOf(t, photo(1200, 900), 100, 1, "")
	small := shrinkPicture("image/jpeg", from)
	got, _ := jpeg.Decode(bytes.NewReader(small))
	if len(small) >= len(from) || got.Bounds().Dx() != 1200 || got.Bounds().Dy() != 900 {
		t.Fatalf("%d became %d, %v", len(from), len(small), got.Bounds())
	}
}

func TestShrinkPicturePNG(t *testing.T) {
	from := image.NewNRGBA(image.Rect(0, 0, 3000, 1500))
	for y := range 1500 {
		for x := range 3000 {
			alpha := uint8(255)
			if x < 1500 {
				alpha = 0
			}
			from.SetNRGBA(x, y, color.NRGBA{uint8(x / 12), uint8(y / 6), uint8(x * y / 40000), alpha})
		}
	}
	write := func(picture image.Image, level png.CompressionLevel) []byte {
		var out bytes.Buffer
		if err := (&png.Encoder{CompressionLevel: level}).Encode(&out, picture); err != nil {
			t.Fatal(err)
		}
		return out.Bytes()
	}
	small := shrinkPicture("image/png", write(from, png.NoCompression))
	got, err := png.Decode(bytes.NewReader(small))
	if err != nil {
		t.Fatal(err)
	}
	if got.Bounds().Dx() != 2560 || got.Bounds().Dy() != 1280 {
		t.Fatal(got.Bounds())
	}
	if _, _, _, alpha := got.At(100, 100).RGBA(); alpha != 0 {
		t.Fatal("the clear part must stay clear")
	}
	want := color.NRGBAModel.Convert(from.At(2343, 1171)).(color.NRGBA)
	have := color.NRGBAModel.Convert(got.At(1999, 999)).(color.NRGBA)
	if have.A != 255 || max(have.R, want.R)-min(have.R, want.R) > 2 || max(have.G, want.G)-min(have.G, want.G) > 2 {
		t.Fatalf("colour %v, want %v", have, want)
	}
	// Within the size nothing changes at all.
	same := image.NewNRGBA(image.Rect(0, 0, 600, 400))
	copy(same.Pix, photo(600, 400).Pix)
	before := write(same, png.NoCompression)
	after := shrinkPicture("image/png", before)
	kept, err := png.Decode(bytes.NewReader(after))
	if err != nil || len(after) >= len(before) {
		t.Fatal(err, len(before), len(after))
	}
	for y := range 400 {
		for x := range 600 {
			if color.NRGBAModel.Convert(kept.At(x, y)) != same.At(x, y) {
				t.Fatal("a pixel changed at", x, y)
			}
		}
	}
	// A moving picture, and one with more than 8 bits, stay as they came.
	moving := append(append(append([]byte{}, before[:33]...), 0, 0, 0, 0, 'a', 'c', 'T', 'L', 0, 0, 0, 0), before[33:]...)
	deep := write(image.NewNRGBA64(image.Rect(0, 0, 300, 300)), png.NoCompression)
	for _, content := range [][]byte{moving, deep} {
		if !bytes.Equal(shrinkPicture("image/png", content), content) {
			t.Fatal("must stay as it came")
		}
	}
}

func TestShrinkPictureLeavesTheRest(t *testing.T) {
	body := bytes.Repeat([]byte("x"), 100_000)
	full := jpegOf(t, photo(2000, 1500), 95, 1, "")
	for _, one := range []struct {
		contentType string
		content     []byte
	}{{"image/gif", body}, {"application/pdf", body}, {"image/webp", body}, {"image/jpeg", body},
		{"image/png", body}, {"image/jpeg", full[:len(full)/2]}, {"image/jpeg", jpegOf(t, photo(50, 50), 100, 1, "")}} {
		if !bytes.Equal(shrinkPicture(one.contentType, one.content), one.content) {
			t.Fatalf("%s of %d bytes must stay as it came", one.contentType, len(one.content))
		}
	}
}
