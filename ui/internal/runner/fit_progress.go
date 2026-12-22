package runner

import (
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type fitProgress struct {
	solver  []workspace.LossPoint
	sampled []workspace.LossPoint
	frames  liveFrameSampler
}

type liveFrameSampler struct {
	intermediate []workspace.LiveFrame
	latest       *workspace.LiveFrame
	latestAt     time.Time
	sampledAt    time.Time
}

func (s *liveFrameSampler) observe(now time.Time, step *odfr.OptimizationStep) {
	if len(step.Spectra) == 0 || len(step.Spectra) > odfr.MaxSpectra {
		return
	}
	frame := workspace.LiveFrame{Iteration: step.Iteration, Evaluations: step.Evaluations, Spectra: make([]workspace.LiveCurve, len(step.Spectra))}
	points := 0
	for _, spectrum := range step.Spectra {
		index, count := spectrum.SpectrumIndex-1, len(spectrum.Hmod)
		points += count
		if index < 0 || index >= len(frame.Spectra) || frame.Spectra[index].Hmod != nil ||
			count == 0 || count != len(spectrum.SmodTotal) || points > workspace.MaxLiveFramePoints {
			return
		}
		frame.Spectra[index] = workspace.LiveCurve{Hmod: slices.Clone(spectrum.Hmod), SmodTotal: slices.Clone(spectrum.SmodTotal)}
	}
	if s.latest != nil && (len(s.intermediate) == 0 || (s.latestAt.Sub(s.sampledAt) >= time.Second &&
		s.latest.Iteration > s.intermediate[len(s.intermediate)-1].Iteration)) && s.latest.Iteration < frame.Iteration {
		if len(s.intermediate) == workspace.MaxLiveFrames-1 {
			copy(s.intermediate, s.intermediate[1:])
			s.intermediate[len(s.intermediate)-1] = *s.latest
		} else {
			s.intermediate = append(s.intermediate, *s.latest)
		}
		s.sampledAt = s.latestAt
	}
	s.latest, s.latestAt = &frame, now
}

func fitLiveFrames(progress map[int]*fitProgress) map[int][]workspace.LiveFrame {
	frames := make(map[int][]workspace.LiveFrame, len(progress))
	for task, state := range progress {
		if state.frames.latest != nil {
			frames[task] = append(state.frames.intermediate, *state.frames.latest)
		}
	}
	return frames
}

func fitLosses(progress map[int]*fitProgress) map[int][]workspace.LossPoint {
	losses := make(map[int][]workspace.LossPoint, len(progress))
	for task, points := range progress {
		if len(points.solver) > 0 {
			losses[task] = points.solver
		} else {
			losses[task] = points.sampled
		}
	}
	return losses
}

type solverLossParser struct {
	taskSpectra []int
	task        int
	reading     bool
	skipRows    int
	lastIter    int
}

func (parser *solverLossParser) line(line string) (int, *workspace.LossPoint) {
	line = strings.TrimSpace(line)
	if rest, ok := strings.CutPrefix(line, "Simulation "); ok {
		task, err := strconv.Atoi(strings.TrimSpace(strings.TrimSuffix(rest, ":")))
		if err == nil && task >= 1 && task <= len(parser.taskSpectra) {
			parser.task = task
			parser.reading = false
			parser.skipRows = 0
			parser.lastIter = -1
		}
		return 0, nil
	}
	if parser.task == 0 {
		return 0, nil
	}
	fields := strings.Fields(line)
	if len(fields) >= 3 && fields[0] == "it" && fields[1] == "LOSS_W" && fields[2] == "LOSS_UNW" {
		parser.reading = true
		return 0, nil
	}
	if !parser.reading {
		return 0, nil
	}
	if strings.HasPrefix(line, "Spectrum SSE contributions:") {
		parser.skipRows = parser.taskSpectra[parser.task-1]
		return 0, nil
	}
	if strings.HasPrefix(line, "Final loss reporting:") || strings.HasPrefix(line, "CPU time:") {
		parser.reading = false
		return 0, nil
	}
	if len(fields) != 3 {
		return 0, nil
	}
	if parser.skipRows > 0 {
		parser.skipRows--
		return 0, nil
	}
	iter, err := strconv.Atoi(fields[0])
	weighted, weightedOK := parseProgressLoss(fields[1])
	unweighted, unweightedOK := parseProgressLoss(fields[2])
	if err != nil || iter <= parser.lastIter || !weightedOK || !unweightedOK {
		return 0, nil
	}
	parser.lastIter = iter
	return parser.task, &workspace.LossPoint{Iter: iter, SSEW: weighted, SSEUnw: &unweighted}
}

func parseProgressLoss(text string) (float64, bool) {
	text = strings.NewReplacer("D", "E", "d", "e").Replace(text)
	value, err := strconv.ParseFloat(text, 64)
	return value, err == nil && !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0
}
