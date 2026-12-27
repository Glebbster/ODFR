cmake_minimum_required(VERSION 3.20)

file(STRINGS "${CMAKE_CURRENT_SOURCE_DIR}/VERSION" ODFR4_VERSION
  LIMIT_COUNT 1
)
string(STRIP "${ODFR4_VERSION}" ODFR4_VERSION)
if(NOT ODFR4_VERSION MATCHES
   "^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.-]+)?$")
  message(FATAL_ERROR
    "VERSION must contain a version such as 4.3.0 or 4.3.1-dev"
  )
endif()
string(REGEX MATCH "^[0-9]+\\.[0-9]+\\.[0-9]+"
  ODFR4_PROJECT_VERSION "${ODFR4_VERSION}"
)

project(ODFR VERSION "${ODFR4_PROJECT_VERSION}" LANGUAGES Fortran)

set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/VERSION")
if(WIN32)
  enable_language(RC)
endif()

function(odfr_windows_version target)
  if(WIN32)
    set(BINARY_NAME "${target}")
    string(REPLACE "." "," FILE_VERSION "${PROJECT_VERSION}")
    set(RELEASE_VERSION "${PROJECT_VERSION}")
    configure_file(platforms/windows/version.rc.in "${ODFR4_GENERATED_DIR}/${target}.rc" @ONLY)
    target_sources(${target} PRIVATE "${ODFR4_GENERATED_DIR}/${target}.rc")
  endif()
endfunction()

option(ODFR4_BUILD_SERIAL "Build the single-process executable without an MPI installation" ON)
option(ODFR4_BUILD_MPI "Build the real MPI executable" OFF)

if(NOT ODFR4_BUILD_SERIAL AND NOT ODFR4_BUILD_MPI)
  message(FATAL_ERROR "Enable ODFR4_BUILD_SERIAL, ODFR4_BUILD_MPI, or both")
endif()

set(ODFR4_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/src/solver")
set(ODFR4_GENERATED_DIR "${CMAKE_CURRENT_BINARY_DIR}/generated")
file(MAKE_DIRECTORY "${ODFR4_GENERATED_DIR}")
configure_file(
  "${ODFR4_SOURCE_DIR}/version.inc.in"
  "${ODFR4_GENERATED_DIR}/version.inc"
  @ONLY
)

set(ODFR4_SOURCES
  "${ODFR4_SOURCE_DIR}/optimization_steps.for"
  "${ODFR4_SOURCE_DIR}/anxlk.f"
  "${ODFR4_SOURCE_DIR}/bessel.f"
  "${ODFR4_SOURCE_DIR}/ccrints.f"
  "${ODFR4_SOURCE_DIR}/cd2km.f"
  "${ODFR4_SOURCE_DIR}/cfs.f"
  "${ODFR4_SOURCE_DIR}/cgltrimy.f"
  "${ODFR4_SOURCE_DIR}/choiceExp.for"
  "${ODFR4_SOURCE_DIR}/covar.f"
  "${ODFR4_SOURCE_DIR}/covrpt.f"
  "${ODFR4_SOURCE_DIR}/cscg.f"
  "${ODFR4_SOURCE_DIR}/enorm.f"
  "${ODFR4_SOURCE_DIR}/eprls.f"
  "${ODFR4_SOURCE_DIR}/fitl.f"
  "${ODFR4_SOURCE_DIR}/fitNL2.for"
  "${ODFR4_SOURCE_DIR}/fz.f"
  "${ODFR4_SOURCE_DIR}/gconvl.f"
  "${ODFR4_SOURCE_DIR}/inkor.for"
  "${ODFR4_SOURCE_DIR}/INPNamDR.for"
  "${ODFR4_SOURCE_DIR}/ipar.f"
  "${ODFR4_SOURCE_DIR}/lfunR.f"
  "${ODFR4_SOURCE_DIR}/librat.for"
  "${ODFR4_SOURCE_DIR}/lmnls.f"
  "${ODFR4_SOURCE_DIR}/lmpar.f"
  "${ODFR4_SOURCE_DIR}/MADR.f"
  "${ODFR4_SOURCE_DIR}/matrll.f"
  "${ODFR4_SOURCE_DIR}/momdls.f"
  "${ODFR4_SOURCE_DIR}/Nl2def1.for"
  "${ODFR4_SOURCE_DIR}/nl2sol_2015.f90"
  "${ODFR4_SOURCE_DIR}/NLSINIT.f"
  "${ODFR4_SOURCE_DIR}/ODFint.for"
  "${ODFR4_SOURCE_DIR}/ODFR4.f"
  "${ODFR4_SOURCE_DIR}/ODFread.for"
  "${ODFR4_SOURCE_DIR}/ODFwrite.for"
  "${ODFR4_SOURCE_DIR}/PARreadN.for"
  "${ODFR4_SOURCE_DIR}/PARwrN.for"
  "${ODFR4_SOURCE_DIR}/plgndr.f"
  "${ODFR4_SOURCE_DIR}/qrfac.f"
  "${ODFR4_SOURCE_DIR}/qrsolv.f"
  "${ODFR4_SOURCE_DIR}/REALFT.f"
  "${ODFR4_SOURCE_DIR}/scmvm.f"
  "${ODFR4_SOURCE_DIR}/SpecOut.for"
  "${ODFR4_SOURCE_DIR}/specread.for"
  "${ODFR4_SOURCE_DIR}/stats.f"
  "${ODFR4_SOURCE_DIR}/stvect.f"
  "${ODFR4_SOURCE_DIR}/tchange.f"
  "${ODFR4_SOURCE_DIR}/w3j.f"
  "${ODFR4_SOURCE_DIR}/WignerL.for"
  "${ODFR4_SOURCE_DIR}/Wignermy.f"
  "${ODFR4_SOURCE_DIR}/xpack.f"
  "${ODFR4_SOURCE_DIR}/zaxpy.f"
  "${ODFR4_SOURCE_DIR}/zaypx.f"
  "${ODFR4_SOURCE_DIR}/zdotu.f"
)

function(odfr4_configure_target target_name)
  target_include_directories("${target_name}" PRIVATE
    "${ODFR4_GENERATED_DIR}"
    "${ODFR4_SOURCE_DIR}"
  )
  set_target_properties("${target_name}" PROPERTIES
    Fortran_MODULE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/modules/${target_name}"
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/bin"
  )

  if(CMAKE_Fortran_COMPILER_ID STREQUAL "GNU")
    target_compile_options("${target_name}" PRIVATE
      $<$<COMPILE_LANGUAGE:Fortran>:-fbacktrace
      -ffixed-line-length-132
      -std=legacy
      -fallow-invalid-boz
      -fallow-argument-mismatch
      -fdec>
      $<$<AND:$<COMPILE_LANGUAGE:Fortran>,$<CONFIG:Debug>>:-fcheck=all>
      $<$<AND:$<COMPILE_LANGUAGE:Fortran>,$<CONFIG:Debug>>:-ffpe-trap=invalid,zero,overflow>
    )
  endif()
endfunction()

if(ODFR4_BUILD_SERIAL)
  add_executable(ODFR_serial
    ${ODFR4_SOURCES}
    "${CMAKE_CURRENT_SOURCE_DIR}/src/compat/serial/mpi_stubs.f90"
  )
  target_include_directories(ODFR_serial BEFORE PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/src/compat/serial"
  )
  odfr_windows_version(ODFR_serial)
  odfr4_configure_target(ODFR_serial)
endif()

if(ODFR4_BUILD_MPI)
  find_package(MPI REQUIRED COMPONENTS Fortran)
  add_executable(ODFR_mpi ${ODFR4_SOURCES})
  target_link_libraries(ODFR_mpi PRIVATE MPI::MPI_Fortran)
  odfr_windows_version(ODFR_mpi)
  odfr4_configure_target(ODFR_mpi)
endif()

include(CTest)
option(ODFR4_TEST_STABILITY "Enable the ten-job stability scenarios" OFF)
if(BUILD_TESTING)
  add_executable(check_realft tests/check_realft.f90 src/solver/REALFT.f src/solver/gconvl.f)
  odfr4_configure_target(check_realft)
  add_test(NAME check_realft COMMAND check_realft)

  add_executable(cscg_completed_steps
    tests/cscg/completed_steps.for
    src/solver/cscg.f src/solver/cgltrimy.f src/solver/cfs.f src/solver/scmvm.f
    src/solver/zaxpy.f src/solver/zaypx.f src/solver/zdotu.f
  )
  odfr4_configure_target(cscg_completed_steps)
  add_test(NAME cscg_completed_steps COMMAND cscg_completed_steps)

  add_executable(optimization_steps_probe
    "${ODFR4_SOURCE_DIR}/optimization_steps.for"
    "${ODFR4_SOURCE_DIR}/nl2sol_2015.f90"
    "${ODFR4_SOURCE_DIR}/Nl2def1.for"
    "${CMAKE_CURRENT_SOURCE_DIR}/tests/optimization_steps/probe.for"
  )
  odfr4_configure_target(optimization_steps_probe)
  find_package(Python3 QUIET COMPONENTS Interpreter)
  if(Python3_Interpreter_FOUND)
    add_test(NAME optimization_steps_observer
      COMMAND "${Python3_EXECUTABLE}"
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/optimization_steps/check_probe.py"
        "$<TARGET_FILE:optimization_steps_probe>"
        "${CMAKE_CURRENT_BINARY_DIR}/tests/observer"
    )
    set_tests_properties(optimization_steps_observer PROPERTIES TIMEOUT 60)

    function(odfr4_add_user_tests suffix mode)
      foreach(check IN ITEMS axial_sites site_limit)
        set(test_name "${check}_${suffix}")
        add_test(NAME "${test_name}"
          COMMAND "${Python3_EXECUTABLE}"
            "${CMAKE_CURRENT_SOURCE_DIR}/tests/check_${check}.py"
            "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
            "${CMAKE_CURRENT_BINARY_DIR}/tests/user"
            ${ARGN}
        )
        set_tests_properties("${test_name}" PROPERTIES
          LABELS "user;regression;${mode}" TIMEOUT 180)
        if(mode STREQUAL "mpi")
          set_tests_properties("${test_name}" PROPERTIES PROCESSORS 2)
        endif()
      endforeach()

      set(scenarios batch output_paths long_paths empty_cg zero_content)
      if(ODFR4_TEST_STABILITY)
        list(APPEND scenarios series)
      endif()
      foreach(scenario IN LISTS scenarios)
        set(test_name "user_${scenario}_${suffix}")
        add_test(NAME "${test_name}"
          COMMAND "${Python3_EXECUTABLE}"
            "${CMAKE_CURRENT_SOURCE_DIR}/tests/test_user_workflow.py"
            "${scenario}"
            "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
            "${CMAKE_CURRENT_BINARY_DIR}/tests/user"
            ${ARGN}
        )
        set_tests_properties("${test_name}" PROPERTIES
          LABELS "user;regression;${mode}" TIMEOUT 900)
        if(scenario STREQUAL "series")
          set_property(TEST "${test_name}" APPEND PROPERTY LABELS stability)
        endif()
        if(mode STREQUAL "mpi")
          set_tests_properties("${test_name}" PROPERTIES PROCESSORS 2)
        endif()
      endforeach()
    endfunction()

    if(ODFR4_BUILD_SERIAL)
      odfr4_add_user_tests(serial serial "$<TARGET_FILE:ODFR_serial>")
    endif()
    if(ODFR4_BUILD_MPI)
      odfr4_add_user_tests(mpi_2 mpi
        "${MPIEXEC_EXECUTABLE}" "${MPIEXEC_NUMPROC_FLAG}" 2
        ${MPIEXEC_PREFLAGS} "$<TARGET_FILE:ODFR_mpi>" ${MPIEXEC_POSTFLAGS})
    endif()

    function(odfr4_add_cache_tests suffix mode ranks)
      add_test(NAME "orientation_cache_${suffix}"
        COMMAND "${Python3_EXECUTABLE}"
          "${CMAKE_CURRENT_SOURCE_DIR}/tests/orientation_cache/check_cache.py"
          "${CMAKE_CURRENT_BINARY_DIR}" "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
          ${ARGN}
      )
      set_tests_properties("orientation_cache_${suffix}" PROPERTIES
        LABELS "regression;orientation_cache;${mode}" PROCESSORS "${ranks}" TIMEOUT 90
      )
      add_test(NAME "orientation_cross_call_${suffix}"
        COMMAND "${Python3_EXECUTABLE}"
          "${CMAKE_CURRENT_SOURCE_DIR}/tests/orientation_cache/check_cross_call.py"
          "${CMAKE_CURRENT_BINARY_DIR}" "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
          "${ranks}" ${ARGN}
      )
      set_tests_properties("orientation_cross_call_${suffix}" PROPERTIES
        LABELS "regression;orientation_cache;${mode}" PROCESSORS "${ranks}" TIMEOUT 300
      )
    endfunction()

    if(ODFR4_BUILD_SERIAL)
      odfr4_add_cache_tests(serial serial 1 "$<TARGET_FILE:ODFR_serial>")
    endif()
    if(ODFR4_BUILD_MPI)
      odfr4_add_cache_tests(mpi_2 mpi 2
        "${MPIEXEC_EXECUTABLE}" "${MPIEXEC_NUMPROC_FLAG}" 2
        ${MPIEXEC_PREFLAGS} "$<TARGET_FILE:ODFR_mpi>" ${MPIEXEC_POSTFLAGS})
    endif()
  endif()

  if(ODFR4_BUILD_SERIAL)
    add_test(NAME smoke_serial
      COMMAND "${CMAKE_COMMAND}"
        "-DODFR4_PROGRAM=$<TARGET_FILE:ODFR_serial>"
        "-DODFR4_INPUT_DIR=${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
        "-DODFR4_RUN_ROOT=${CMAKE_CURRENT_BINARY_DIR}/tests"
        "-DODFR4_TEST_NAME=serial"
        "-DODFR4_EXPECTED_VERSION=${ODFR4_VERSION}"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/run_smoke.cmake"
    )
    set_tests_properties(smoke_serial PROPERTIES LABELS "smoke;serial" TIMEOUT 900)

    add_test(NAME hgo_h2_rt_serial
      COMMAND "${CMAKE_COMMAND}"
        "-DODFR4_PROGRAM=$<TARGET_FILE:ODFR_serial>"
        "-DODFR4_INPUT_DIR=${CMAKE_CURRENT_SOURCE_DIR}/tests/hgo_h2_rt/input"
        "-DODFR4_RUN_ROOT=${CMAKE_CURRENT_BINARY_DIR}/tests"
        "-DODFR4_TEST_NAME=hgo_h2_rt_serial"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/hgo_h2_rt/run_hgo_h2_rt.cmake"
    )
    set_tests_properties(hgo_h2_rt_serial PROPERTIES
      LABELS "regression;hgo_h2_rt;serial"
      TIMEOUT 900
    )
  endif()

  if(ODFR4_BUILD_MPI)
    add_test(NAME smoke_mpi_2
      COMMAND "${CMAKE_COMMAND}"
        "-DODFR4_PROGRAM=$<TARGET_FILE:ODFR_mpi>"
        "-DODFR4_INPUT_DIR=${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/input"
        "-DODFR4_RUN_ROOT=${CMAKE_CURRENT_BINARY_DIR}/tests"
        "-DODFR4_TEST_NAME=mpi_2"
        "-DODFR4_EXPECTED_VERSION=${ODFR4_VERSION}"
        "-DODFR4_MPIEXEC=${MPIEXEC_EXECUTABLE}"
        "-DODFR4_NUMPROC_FLAG=${MPIEXEC_NUMPROC_FLAG}"
        "-DODFR4_NUMPROCS=2"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/smoke/run_smoke.cmake"
    )
    set_tests_properties(smoke_mpi_2 PROPERTIES LABELS "smoke;mpi" TIMEOUT 900)

    add_test(NAME hgo_h2_rt_mpi_2
      COMMAND "${CMAKE_COMMAND}"
        "-DODFR4_PROGRAM=$<TARGET_FILE:ODFR_mpi>"
        "-DODFR4_INPUT_DIR=${CMAKE_CURRENT_SOURCE_DIR}/tests/hgo_h2_rt/input"
        "-DODFR4_RUN_ROOT=${CMAKE_CURRENT_BINARY_DIR}/tests"
        "-DODFR4_TEST_NAME=hgo_h2_rt_mpi_2"
        "-DODFR4_MPIEXEC=${MPIEXEC_EXECUTABLE}"
        "-DODFR4_NUMPROC_FLAG=${MPIEXEC_NUMPROC_FLAG}"
        "-DODFR4_NUMPROCS=2"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/hgo_h2_rt/run_hgo_h2_rt.cmake"
    )
    set_tests_properties(hgo_h2_rt_mpi_2 PROPERTIES
      LABELS "regression;hgo_h2_rt;mpi"
      TIMEOUT 900
    )
  endif()
endif()
