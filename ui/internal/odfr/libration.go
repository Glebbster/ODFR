package odfr

import "math"

// librationAverage mirrors librat.for on the six magnetic values that
// xpack averages before building xfit.
func librationAverage(model int, magnetic, angles [6]float64) [6]float64 {
	const radian = math.Pi / 180
	const rndoff = 2.220446049250313e-16
	result := magnetic
	switch model {
	case 1, 4:
		var mixing [3]float64
		for i := range mixing {
			angle := angles[i] * radian
			if model == 1 {
				mixing[i] = angle
			} else if twice := 2 * angle; math.Abs(twice) > rndoff {
				mixing[i] = 0.5 * (1 - math.Sin(twice)/twice)
			}
		}
		for _, k := range []int{0, 3} {
			x, y, z := magnetic[k], magnetic[k+1], magnetic[k+2]
			result[k] = x + (z-x)*mixing[1] + (y-x)*mixing[2]
			result[k+1] = y + (z-y)*mixing[0] + (x-y)*mixing[2]
			result[k+2] = z + (y-z)*mixing[0] + (x-z)*mixing[1]
		}
	case 2:
		for axis := 0; axis < 3; axis++ {
			twice := angles[axis] * radian * 2
			if twice == 0 {
				continue
			}
			p1 := math.Sin(twice) / twice
			j, k := (axis+1)%3, (axis+2)%3
			for _, offset := range []int{0, 3} {
				a, b := result[offset+j], result[offset+k]
				result[offset+j] = (a*(1+p1) + b*(1-p1)) / 2
				result[offset+k] = (a*(1-p1) + b*(1+p1)) / 2
			}
		}
	case 3:
		sinFi, cosFi := math.Sincos(angles[3] * radian)
		sinTheta, cosTheta := math.Sincos(angles[4] * radian)
		sinPsi, cosPsi := math.Sincos(angles[5] * radian)
		frame := [3][3]float64{
			{cosPsi*cosFi - cosTheta*sinPsi*sinFi, -cosPsi*sinFi - cosTheta*sinPsi*cosFi, sinTheta * sinPsi},
			{sinPsi*cosFi + cosTheta*cosPsi*sinFi, -sinPsi*sinFi + cosTheta*cosPsi*cosFi, -sinTheta * cosPsi},
			{sinTheta * sinFi, sinTheta * cosFi, cosTheta},
		}
		for axis, direction := range frame {
			angle := angles[axis] * radian
			if angle == 0 {
				continue
			}
			sinc2 := math.Sin(2*angle) / 2 / angle
			sinc := math.Sin(angle) / angle
			q1 := (1 + sinc2) / 2
			q2 := sinc - q1
			q3 := 1 - sinc - q2
			q4 := (1 - sinc2) / 2
			s := [3]float64{
				(3*direction[0]*direction[0] - 1) / 2,
				(3*direction[1]*direction[1] - 1) / 2,
				(3*direction[2]*direction[2] - 1) / 2,
			}
			for _, k := range []int{0, 3} {
				sample := [3]float64{result[k], result[k+1], result[k+2]}
				const twoThirds = 2.0 / 3.0
				qq3 := ((sample[0]+sample[1]+sample[2])/3 + twoThirds*(sample[0]*s[0]+sample[1]*s[1]+sample[2]*s[2])) * q3 / 3
				for i, v := range sample {
					j, l := (i+1)%3, (i+2)%3
					factor := 2*s[i] + 1
					result[k+i] = (q1+twoThirds*q2*factor)*v + qq3*factor +
						q4*((2*s[j]+1)*sample[l]+(2*s[l]+1)*sample[j])/3
				}
			}
		}
	}
	return result
}
