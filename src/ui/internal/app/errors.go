package app

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"os/exec"
	"strconv"
	"strings"

	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

// CodedError is the serializable error payload used by the desktop and other
// service clients. Task and spectrum parameters are one-based decimal strings.
// Spectrum is "0" for an error that applies to the whole task, such as OdfOut.
type CodedError struct {
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Params  map[string]string `json:"params,omitempty"`
}

func (e *CodedError) Error() string { return e.Message }

// ErrorInfo exposes the same JSON fields without implementing error. Wails
// treats return values that implement error as promise rejections.
type ErrorInfo CodedError

type codedCause struct {
	*CodedError
	cause error
}

func (e codedCause) Unwrap() []error { return []error{e.CodedError, e.cause} }

type transportError struct {
	cause   error
	message string
}

func (e *transportError) Error() string { return e.message }
func (e *transportError) Unwrap() error { return e.cause }

// ErrorDetails extracts a coded error through wrapping or errors.Join. It
// retains the full diagnostic text. The desktop includes this DTO as
// codedError on run:finished when a detached run fails with a known code.
func ErrorDetails(err error) *CodedError {
	var transported *transportError
	if errors.As(err, &transported) {
		err = transported.cause
	}
	var coded *CodedError
	if !errors.As(err, &coded) || coded == nil {
		return nil
	}
	return &CodedError{Code: coded.Code, Message: err.Error(), Params: maps.Clone(coded.Params)}
}

const errorPrefix = "[ODFR_ERR:"

// FormatError adapts a service error to a string-only transport such as a
// Wails promise rejection. A coded string consists of "[ODFR_ERR:", the DTO
// JSON encoded with unpadded URL-safe base64, "] ", and the human diagnostic.
// The desktop can decode it from the rejection's message with ParseErrorCode.
func FormatError(err error) string {
	if err == nil {
		return ""
	}
	if details := ErrorDetails(err); details != nil {
		return formatCodedError(details)
	}
	return err.Error()
}

func formatCodedError(details *CodedError) string {
	data, err := json.Marshal(details)
	if err != nil {
		return details.Message
	}
	return errorPrefix + base64.RawURLEncoding.EncodeToString(data) + "] " + details.Message
}

// TransportError applies the Wails error envelope at the binding boundary.
// Service code and CLI callers retain the original readable error. Errors
// already carrying the envelope can pass through without another encoding.
func TransportError(err error) error {
	var transported *transportError
	if errors.As(err, &transported) {
		return err
	}
	if details := ErrorDetails(err); details != nil {
		return &transportError{cause: err, message: formatCodedError(details)}
	}
	return err
}

// ParseErrorCode returns the structured DTO from a FormatError message, or
// nil for an ordinary error string or a malformed envelope.
func ParseErrorCode(message string) *CodedError {
	rest, ok := strings.CutPrefix(message, errorPrefix)
	if !ok {
		return nil
	}
	encoded, _, ok := strings.Cut(rest, "] ")
	if !ok {
		return nil
	}
	data, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return nil
	}
	var details CodedError
	if err := json.Unmarshal(data, &details); err != nil || details.Code == "" {
		return nil
	}
	return &details
}

func missingInput(task, spectrum int, role, path, message string) *CodedError {
	return &CodedError{
		Code: string(runner.ValidationMissingInput), Message: message,
		Params: map[string]string{"task": strconv.Itoa(task), "spectrum": strconv.Itoa(spectrum), "role": role, "path": path},
	}
}

func revisionConflict(path, message string) *CodedError {
	return &CodedError{Code: "revision_conflict", Message: message, Params: map[string]string{"path": path}}
}

func labelError(label string, err error) error {
	if err == nil {
		return nil
	}
	return codedCause{&CodedError{Code: "invalid_label", Message: err.Error(), Params: map[string]string{"label": label}}, err}
}

func workspaceError(err error, dir string) error {
	if errors.Is(err, workspace.ErrBusy) {
		return codedCause{&CodedError{Code: "workspace_busy", Message: err.Error(), Params: map[string]string{"dir": dir}}, err}
	}
	return err
}

func mapRunError(err error, dir string) error {
	var validation *runner.ValidationError
	if errors.As(err, &validation) {
		var params map[string]string
		switch validation.Kind {
		case runner.ValidationMissingInput:
			return codedCause{missingInput(validation.Task, validation.Spectrum, validation.Role, validation.Path, err.Error()), err}
		case runner.ValidationReversedField:
			params = map[string]string{"task": strconv.Itoa(validation.Task), "spectrum": strconv.Itoa(validation.Spectrum), "path": validation.Path}
		case runner.ValidationEmptyOutputs:
			params = map[string]string{"task": strconv.Itoa(validation.Task), "spectrum": strconv.Itoa(validation.Spectrum), "kind": validation.OutputKind}
		case runner.ValidationInvalidFitKcontrol:
			params = map[string]string{"task": strconv.Itoa(validation.Task), "path": validation.Path, "kcontrol": strconv.Itoa(validation.Kcontrol)}
		case runner.ValidationInvalidLabel:
			params = map[string]string{"label": validation.Label}
		}
		return codedCause{&CodedError{Code: string(validation.Kind), Message: err.Error(), Params: params}, err}
	}
	var binary *exec.Error
	if errors.As(err, &binary) {
		return codedCause{&CodedError{Code: "solver_not_found", Message: err.Error(), Params: map[string]string{"binary": binary.Name}}, err}
	}
	if errors.Is(err, runner.ErrRevisionConflict) {
		return codedCause{revisionConflict(dir, err.Error()), err}
	}
	return workspaceError(err, dir)
}
