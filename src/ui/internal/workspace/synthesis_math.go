package workspace

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

type SynthesisDistortions struct {
	NoiseMode  string  `json:"noiseMode"`
	NoiseSNR   float64 `json:"noiseSNR"`
	NoiseSigma float64 `json:"noiseSigma"`
	Seed       string  `json:"seed"`
	BaselineC0 float64 `json:"baselineC0"`
	BaselineC1 float64 `json:"baselineC1"`
	BaselineC2 float64 `json:"baselineC2"`
}

// DistortSpectrum adds the baseline and deterministic Gaussian noise used in the UI preview.
func DistortSpectrum(h, clean []float64, d SynthesisDistortions) ([]float64, error) {
	if len(h) != len(clean) || len(h) == 0 {
		return nil, fmt.Errorf("synthesis field and signal must have the same nonzero length")
	}
	var peak float64
	low, high := h[0], h[0]
	for i, field := range h {
		if !finiteStarter(field) || !finiteStarter(clean[i]) {
			return nil, fmt.Errorf("synthesis field and signal must be finite at point %d", i+1)
		}
		low, high = min(low, field), max(high, field)
		peak = max(peak, math.Abs(clean[i]))
	}
	span := high - low
	if !finiteStarter(span) || !finiteStarter(d.BaselineC0) || !finiteStarter(d.BaselineC1) || !finiteStarter(d.BaselineC2) {
		return nil, fmt.Errorf("synthesis field range and baseline coefficients must be finite")
	}
	var sigma float64
	switch d.NoiseMode {
	case "", "none":
	case "snr":
		if !finiteStarter(d.NoiseSNR) || d.NoiseSNR <= 0 {
			return nil, fmt.Errorf("synthesis SNR must be positive and finite")
		}
		sigma = peak / d.NoiseSNR
	case "sigma":
		if !finiteStarter(d.NoiseSigma) || d.NoiseSigma < 0 {
			return nil, fmt.Errorf("synthesis sigma must be nonnegative and finite")
		}
		sigma = d.NoiseSigma
	default:
		return nil, fmt.Errorf("unknown synthesis noise mode %q", d.NoiseMode)
	}
	if !finiteStarter(sigma) {
		return nil, fmt.Errorf("synthesis sigma is out of range")
	}
	var rng splitMix64
	seed := strings.TrimSpace(d.Seed)
	if seed != "" || (d.NoiseMode != "" && d.NoiseMode != "none") {
		value, err := strconv.ParseUint(seed, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("synthesis seed must be a decimal uint64")
		}
		rng = splitMix64(value)
	}
	c0, c1, c2 := d.BaselineC0/100, d.BaselineC1/100, d.BaselineC2/100
	signal := make([]float64, len(clean))
	var z0, z1 float64
	for i, field := range h {
		u := 0.0
		if span > 0 {
			u = 2*((field-low)/span) - 1
		}
		baseline := peak * (c0 + c1*u + c2*(u*u-1.0/3))
		signal[i] = clean[i] + baseline
		if sigma != 0 {
			if i%2 == 0 {
				z0, z1 = rng.normalPair()
				signal[i] += sigma * z0
			} else {
				signal[i] += sigma * z1
			}
		}
		if !finiteStarter(signal[i]) {
			return nil, fmt.Errorf("synthesis signal is out of range at point %d", i+1)
		}
	}
	return signal, nil
}

type splitMix64 uint64

func (s *splitMix64) nextUint64() uint64 {
	*s += 0x9e3779b97f4a7c15
	z := uint64(*s)
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

func (s *splitMix64) normalPair() (float64, float64) {
	const twoTo53 = 1 << 53
	u1 := max(float64(s.nextUint64()>>11)/twoTo53, 1e-16)
	u2 := float64(s.nextUint64()>>11) / twoTo53
	radius := math.Sqrt(-2 * math.Log(u1))
	angle := 2 * math.Pi * u2
	return radius * math.Cos(angle), radius * math.Sin(angle)
}
