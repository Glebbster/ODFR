package odfr

import (
	"fmt"
	"os"
	"strings"
)

const (
	MaxPath    = 4096
	MaxTasks   = 10
	MaxSpectra = 20
)

type NamFile struct {
	Path     string    `json:"path"`
	Tasks    []NamTask `json:"tasks"`
	Encoding string    `json:"encoding,omitempty"`
	Raw      string    `json:"raw,omitempty"`
	Source   []byte    `json:"source,omitempty"`
}

type NamTask struct {
	Index   int           `json:"index"`
	OdfIn   string        `json:"odfIn"`
	OdfOut  string        `json:"odfOut"`
	Spectra []NamSpectrum `json:"spectra"`
}

type NamSpectrum struct {
	ParIn   string `json:"parIn"`
	ParOut  string `json:"parOut"`
	SpecIn  string `json:"specIn"`
	SpecOut string `json:"specOut"`
	OdfType int    `json:"odfType"`
}

func ParseNam(path string, data []byte) (*NamFile, error) {
	encoding := detectEncoding(data)
	result, doc := readNam(path, data, encoding)
	if doc.err != nil {
		return nil, doc.err
	}
	result.Raw = decode(data, encoding)
	result.Source = append([]byte(nil), data...)
	return result, nil
}

func ReadNam(path string) (*NamFile, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseNam(path, data)
}

func readNam(path string, data []byte, encoding string) (*NamFile, *document) {
	file := &NamFile{Path: path, Encoding: encoding}
	doc := newReader(path, data, encoding)
	for i := 1; doc.err == nil; i++ {
		header := ""
		doc.row(fmt.Sprintf("task %d header", i), "", &header)
		if strings.HasPrefix(header, "end") {
			doc.records[len(doc.records)-1].id = "end"
			doc.records[len(doc.records)-1].values[0] = quoteString("end")
			break
		}
		if i > MaxTasks {
			doc.fail("more than %d tasks", MaxTasks)
			break
		}
		task := NamTask{Index: i}
		visitNamTask(doc, &task, i)
		file.Tasks = append(file.Tasks, task)
	}
	return file, doc
}

func visitNamTask(doc *document, task *NamTask, number int) {
	count := len(task.Spectra)
	doc.row(fmt.Sprintf("task %d ODF paths", number), "", &task.OdfIn, &task.OdfOut, &count)
	if count < 0 || count > MaxSpectra {
		doc.fail("spectrum count %d falls outside 0–%d", count, MaxSpectra)
		return
	}
	if doc.reading {
		task.Spectra = make([]NamSpectrum, count)
	}
	checkNamPath(doc, task.OdfIn)
	checkNamPath(doc, task.OdfOut)
	for i := range task.Spectra {
		spectrum := &task.Spectra[i]
		doc.row(fmt.Sprintf("task %d spectrum %d", number, i+1), "",
			&spectrum.ParIn, &spectrum.ParOut, &spectrum.SpecIn, &spectrum.SpecOut, &spectrum.OdfType)
		for _, path := range []string{spectrum.ParIn, spectrum.ParOut, spectrum.SpecIn, spectrum.SpecOut} {
			checkNamPath(doc, path)
		}
	}
}

func checkNamPath(doc *document, path string) {
	encoded, err := encode(strings.TrimRight(path, " "), doc.encoding)
	if err != nil {
		doc.fail("%v", err)
	} else if len(encoded) > MaxPath {
		doc.fail("path exceeds %d bytes", MaxPath)
	} else if strings.ContainsAny(path, "\r\n\x00") {
		doc.fail("path contains a line break or null character")
	}
}

func MarshalNam(file *NamFile) ([]byte, error) {
	if file == nil {
		return nil, fmt.Errorf("missing NAM file")
	}
	if len(file.Tasks) > MaxTasks {
		return nil, fmt.Errorf("more than %d tasks", MaxTasks)
	}
	sourceEncoding := detectEncoding(file.Source)
	encoding := file.Encoding
	if encoding == "" {
		encoding = sourceEncoding
	}
	var original *document
	var sourceModel *NamFile
	if len(file.Source) > 0 {
		source := file.Source
		if sourceEncoding != encoding {
			var err error
			source, err = encode(decode(source, sourceEncoding), encoding)
			if err != nil {
				return nil, err
			}
		}
		sourceModel, original = readNam(file.Path, source, encoding)
	}
	doc := &document{path: file.Path, encoding: encoding}
	for i, task := range file.Tasks {
		headerID := fmt.Sprintf("task %d header", i+1)
		if sourceModel != nil && i < len(sourceModel.Tasks) {
			// A task label may be any token whose first three bytes do not
			// read "end". Keep its original spelling and trailing text.
			for j := range original.records {
				if original.records[j].id == headerID {
					original.records[j].values, original.records[j].tokens = nil, nil
					break
				}
			}
			doc.row(headerID, "")
		} else {
			index := i + 1
			doc.row(headerID, "", &index)
		}
		visitNamTask(doc, &task, i+1)
	}
	end := "end"
	doc.row("end", "", &end)
	return patch(original, doc)
}
