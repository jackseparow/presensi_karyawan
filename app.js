const SUPABASE_URL = "https://mnazsfktwborbbjvmpwu.supabase.co/rest/v1/";
const SUPABASE_ANON_KEY = "sb_publishable_bzXyXcyOcJ2jGESFSXF0tg_EDb681iy";
const BUCKET_NAME = "selfie-attendance";
const STORAGE_KEY_LAST_EMP = "presensi_last_employee_id";

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const employeeSelect = document.getElementById("employeeSelect");
const todaySummary = document.getElementById("todaySummary");
const checkGpsBtn = document.getElementById("checkGpsBtn");
const gpsInfo = document.getElementById("gpsInfo");
const selfieInput = document.getElementById("selfieInput");
const selfiePreview = document.getElementById("selfiePreview");
const submitBtn = document.getElementById("submitBtn");
const resultMessage = document.getElementById("resultMessage");

let employeesCache = [];
let currentGps = null;
let compressedSelfieBlob = null;
let todayLog = null;

function getTodayDateWIB() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function getDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function getSelectedEmployee() {
  return employeesCache.find((e) => e.id === employeeSelect.value) || null;
}

function getAttendanceMode() {
  if (!todayLog || !todayLog.clock_in_at) return "clock_in";
  if (!todayLog.clock_out_at) return "clock_out";
  return "completed";
}

function refreshSubmitState() {
  const emp = getSelectedEmployee();
  const mode = getAttendanceMode();

  if (!emp) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Pilih Karyawan Dulu";
    return;
  }

  if (mode === "completed") {
    submitBtn.disabled = true;
    submitBtn.textContent = "Presensi Hari Ini Sudah Lengkap";
    return;
  }

  submitBtn.textContent = mode === "clock_in" ? "Kirim Absen Masuk" : "Kirim Absen Pulang";
  submitBtn.disabled = !(currentGps && compressedSelfieBlob);
}

async function loadEmployees() {
  const { data, error } = await supabaseClient
    .from("employees")
    .select("id, employee_code, full_name, office_name, office_lat, office_lng, radius_meters")
    .eq("is_active", true)
    .order("employee_code", { ascending: true });

  if (error) {
    resultMessage.innerHTML = `<span class="warn">Gagal memuat karyawan:</span> ${error.message}`;
    return;
  }

  employeesCache = data || [];
  employeeSelect.innerHTML = '<option value="">-- Pilih Nama Karyawan --</option>';

  for (const emp of employeesCache) {
    const opt = document.createElement("option");
    opt.value = emp.id;
    opt.textContent = `${emp.full_name} (${emp.employee_code})`;
    employeeSelect.appendChild(opt);
  }

  const savedId = localStorage.getItem(STORAGE_KEY_LAST_EMP);
  if (savedId && employeesCache.some((e) => e.id === savedId)) {
    employeeSelect.value = savedId;
    await onEmployeeChange();
  } else {
    refreshSubmitState();
  }
}

async function onEmployeeChange() {
  const emp = getSelectedEmployee();
  currentGps = null;
  gpsInfo.textContent = "Lokasi belum dicek untuk sesi ini.";
  todayLog = null;

  if (!emp) {
    todaySummary.textContent = "Pilih nama karyawan untuk melihat status hari ini.";
    refreshSubmitState();
    return;
  }

  localStorage.setItem(STORAGE_KEY_LAST_EMP, emp.id);
  const workDate = getTodayDateWIB();

  const { data, error } = await supabaseClient
    .from("attendance_logs")
    .select("*")
    .eq("employee_id", emp.id)
    .eq("work_date", workDate)
    .maybeSingle();

  if (error) {
    todaySummary.innerHTML = `<span class="warn">Gagal cek status hari ini:</span> ${error.message}`;
    refreshSubmitState();
    return;
  }

  todayLog = data;

  if (!todayLog || !todayLog.clock_in_at) {
    todaySummary.innerHTML = `Tanggal <strong>${workDate}</strong>: Belum <strong>Absen Masuk</strong>.`;
  } else if (!todayLog.clock_out_at) {
    const jamMasuk = new Date(todayLog.clock_in_at).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
    todaySummary.innerHTML = `Tanggal <strong>${workDate}</strong>: Sudah masuk pukul <strong>${jamMasuk}</strong> (${todayLog.status_in}). Silakan lakukan <strong>Absen Pulang</strong>.`;
  } else {
    const jamMasuk = new Date(todayLog.clock_in_at).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
    const jamPulang = new Date(todayLog.clock_out_at).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
    todaySummary.innerHTML = `Tanggal <strong>${workDate}</strong>: Masuk <strong>${jamMasuk}</strong>, Pulang <strong>${jamPulang}</strong>. Presensi selesai.`;
  }

  refreshSubmitState();
}

function handleCheckGps() {
  const emp = getSelectedEmployee();
  if (!emp) {
    gpsInfo.innerHTML = `<span class="warn">Pilih nama karyawan terlebih dahulu.</span>`;
    return;
  }
  if (!navigator.geolocation) {
    gpsInfo.innerHTML = `<span class="warn">Browser tidak mendukung GPS.</span>`;
    return;
  }

  gpsInfo.textContent = "Mengambil koordinat GPS...";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const accuracy = pos.coords.accuracy;
      const distanceMeters = getDistanceMeters(lat, lng, emp.office_lat, emp.office_lng);
      const isWithinRadius = distanceMeters <= emp.radius_meters;

      currentGps = {
        lat,
        lng,
        accuracy,
        distanceMeters: Number(distanceMeters.toFixed(2)),
        status: isWithinRadius ? "valid" : "out_of_radius"
      };

      gpsInfo.innerHTML = isWithinRadius
        ? `<span class="ok">Dalam Radius (${currentGps.distanceMeters} m / maks ${emp.radius_meters} m)</span><br>Akurasi GPS: ±${Math.round(accuracy)} m`
        : `<span class="warn">Di Luar Radius (${currentGps.distanceMeters} m / maks ${emp.radius_meters} m)</span><br>Akurasi GPS: ±${Math.round(accuracy)} m`;

      refreshSubmitState();
    },
    (err) => {
      currentGps = null;
      gpsInfo.innerHTML = `<span class="warn">Gagal ambil GPS:</span> ${err.message}`;
      refreshSubmitState();
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
  );
}

async function compressImage(file, maxWidth = 800, quality = 0.7) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Gagal mengompres selfie."))),
      "image/jpeg",
      quality
    );
  });
}

async function handleSelfieChange(e) {
  const file = e.target.files?.[0];
  if (!file) {
    compressedSelfieBlob = null;
    selfiePreview.style.display = "none";
    refreshSubmitState();
    return;
  }

  try {
    compressedSelfieBlob = await compressImage(file);
    selfiePreview.src = URL.createObjectURL(compressedSelfieBlob);
    selfiePreview.style.display = "block";
    resultMessage.textContent = `Selfie siap diunggah (${Math.round(compressedSelfieBlob.size / 1024)} KB).`;
  } catch (err) {
    compressedSelfieBlob = null;
    resultMessage.innerHTML = `<span class="warn">Error kompres foto:</span> ${err.message}`;
  }
  refreshSubmitState();
}

async function handleSubmitAttendance() {
  const emp = getSelectedEmployee();
  const mode = getAttendanceMode();
  if (!emp || !currentGps || !compressedSelfieBlob || mode === "completed") return;

  submitBtn.disabled = true;
  resultMessage.textContent = "Mengunggah foto selfie dan menyimpan presensi...";

  const workDate = getTodayDateWIB();
  const suffix = mode === "clock_in" ? "in" : "out";
  const filePath = `${workDate}/${emp.employee_code}/${suffix}.jpg`;

  const { error: uploadError } = await supabaseClient.storage
    .from(BUCKET_NAME)
    .upload(filePath, compressedSelfieBlob, {
      contentType: "image/jpeg",
      upsert: true
    });

  if (uploadError) {
    resultMessage.innerHTML = `<span class="warn">Gagal upload selfie:</span> ${uploadError.message}`;
    refreshSubmitState();
    return;
  }

  const nowIso = new Date().toISOString();

  if (mode === "clock_in") {
    const { error: insertError } = await supabaseClient
      .from("attendance_logs")
      .insert({
        employee_id: emp.id,
        work_date: workDate,
        clock_in_at: nowIso,
        clock_in_lat: currentGps.lat,
        clock_in_lng: currentGps.lng,
        clock_in_distance_m: currentGps.distanceMeters,
        clock_in_selfie_path: filePath,
        status_in: currentGps.status
      });

    if (insertError) {
      resultMessage.innerHTML = `<span class="warn">Gagal simpan absen masuk:</span> ${insertError.message}`;
      refreshSubmitState();
      return;
    }
  } else {
    const { error: updateError } = await supabaseClient
      .from("attendance_logs")
      .update({
        clock_out_at: nowIso,
        clock_out_lat: currentGps.lat,
        clock_out_lng: currentGps.lng,
        clock_out_distance_m: currentGps.distanceMeters,
        clock_out_selfie_path: filePath,
        status_out: currentGps.status
      })
      .eq("id", todayLog.id);

    if (updateError) {
      resultMessage.innerHTML = `<span class="warn">Gagal simpan absen pulang:</span> ${updateError.message}`;
      refreshSubmitState();
      return;
    }
  }

  resultMessage.innerHTML = `<span class="ok">Presensi (${mode === "clock_in" ? "Masuk" : "Pulang"}) berhasil tersimpan!</span>`;
  compressedSelfieBlob = null;
  selfieInput.value = "";
  selfiePreview.style.display = "none";
  await onEmployeeChange();
}

employeeSelect.addEventListener("change", onEmployeeChange);
checkGpsBtn.addEventListener("click", handleCheckGps);
selfieInput.addEventListener("change", handleSelfieChange);
submitBtn.addEventListener("click", handleSubmitAttendance);

loadEmployees();
