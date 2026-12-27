program check_realft
  use iso_fortran_env, only: real64
  use ieee_arithmetic, only: ieee_is_finite
  implicit none
  integer, parameter :: n = 1024, half = n/2
  real(real64), parameter :: step = 2*acos(-1.0_real64)/n, width = 1.5_real64
  real(real64) :: signal(n), packed(n), expected(n), phase(n), broadened(n)
  real(real64) :: forward_error, inverse_error, convolution_error
  integer :: j, k

  ! Include DC, Nyquist, and two harmonics with nontrivial twiddle factors.
  do j = 0, n-1
    signal(j+1) = sample(j, 0.0_real64)
    broadened(j+1) = sample(j, width)
  end do

  ! Direct DFT with REALFT's positive sign and packed DC/Nyquist pair.
  expected(1) = sum(signal)
  expected(2) = sum(signal(1::2)) - sum(signal(2::2))
  do k = 1, half-1
    do j = 0, n-1
      phase(j+1) = step*mod(j*k, n)
    end do
    expected(2*k+1) = dot_product(signal, cos(phase))
    expected(2*k+2) = dot_product(signal, sin(phase))
  end do

  packed = signal
  call realft(packed, half, 1)
  if (.not. all(ieee_is_finite(packed))) error stop "nonfinite FFT"
  forward_error = maxval(abs(packed - expected))/n
  call realft(packed, half, -1)
  if (.not. all(ieee_is_finite(packed))) error stop "nonfinite inverse FFT"
  inverse_error = maxval(abs(packed/half - signal))

  ! Unit field spacing, no extra nuclei, and no zero padding.
  call gconvl(signal, width, 1.0_real64, n, n, [0.0_real64], [0], 0)
  if (.not. all(ieee_is_finite(signal))) error stop "nonfinite convolution"
  convolution_error = maxval(abs(signal - broadened))

  print '(a,3es14.5)', 'Max error (DFT / N, round trip, Gaussian convolution): ', &
      forward_error, inverse_error, convolution_error
  if (max(forward_error, inverse_error, convolution_error) > 1.0e-12_real64) &
      error stop "REALFT precision regression"

contains
  real(real64) function sample(index, w)
    integer, intent(in) :: index
    real(real64), intent(in) :: w
    real(real64) :: angle
    angle = step*index
    ! Each Fourier mode is attenuated by exp(-(frequency * width)**2 / 8).
    sample = 0.25_real64 + 0.125_real64*(-1)**index*exp(-(half*step*w)**2/8) &
        + cos(7*angle)*exp(-(7*step*w)**2/8) &
        + 0.8_real64*sin(65*angle)*exp(-(65*step*w)**2/8)
  end function sample
end program check_realft
