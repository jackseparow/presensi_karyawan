const SUPABASE_URL = "https://mnazsfktwborbbjvmpwu.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_bzXyXcyOcJ2jGESFSXF0tg_EDb681iy";
const BUCKET_NAME = "selfie_attendance";
const LAST_EMP_STORAGE_KEY = "presensi_last_employee_id_v1";

const DEFAULT_OFFICE = {
  office_name: "Kantor Utama",
  office_lat: -7.754378876910356,
  office_lng: 110.40573538539907,
  radius_meters: 10,
};

let supabaseClient = null;
let employeesMap = new Map();
let currentGps = null;
let compressedSelfieBlob = null;
let compressedSelfiePreviewUrl = null;
let todayAttendanceRow = null;
let listenersAttached = false;

function resolveElement(ids) {
  for (const id of ids) {
    const found = document.getElementById(id);
    if (found) return found;
  }
  return null;
}

const el = {
  employeeSelect: null,
  employeeInfo: null,
  todayStatusBox: null,
  btnCheckGps: null,
  gpsStatusBox: null,
  selfieInput: null,
  selfiePreview: null,
  selfieMeta: null,
  btnClockIn: null,
  btnClockOut: null,
  btnSubmit: null,
  globalStatus: null,
};

function bindElements() {
  el.employeeSelect = resolveElement(["employeeSelect", "employee_select", "karyawanSelect"]);
  el.employeeInfo = resolveElement(["employeeInfo", "employee_info", "karyawanInfo"]);
  el.todayStatusBox = resolveElement([
    "todayStatusBox",
    "todaySummary",
    "today_status",
    "statusHariIni",
  ]);
  el.btnCheckGps = resolveElement(["checkGpsBtn", "btnCheckGps", "btnGps", "cekGpsBtn"]);
  el.gpsStatusBox = resolveElement([
    "gpsInfo",
    "gpsStatusBox",
    "gps_status",
    "gpsStatus",
    "statusGps",
  ]);
  el.selfieInput = resolveElement(["selfieInput", "selfie_input", "cameraInput", "fotoInput"]);
  el.selfiePreview = resolveElement(["selfiePreview", "selfie_preview", "previewFoto"]);
  el.selfieMeta = resolveElement(["selfieMeta", "selfie_meta", "fotoMeta"]);
  el.btnClockIn = resolveElement(["btnClockIn", "clockInBtn", "btnMasuk", "absenMasukBtn"]);
  el.btnClockOut = resolveElement(["btnClockOut", "clockOutBtn", "btnPulang", "absenPulangBtn"]);
  el.btnSubmit = resolveElement(["submitBtn", "btnSubmit"]);
  el.globalStatus = resolveElement([
    "resultMessage",
    "globalStatus",
    "global_status",
    "statusBox",
    "statusMessage",
  ]);
}

function setGlobalStatus(message, type = "info") {
  bindElements();
  if (!el.globalStatus) return;
  el.globalStatus.textContent = message;
  el.globalStatus.dataset.statusType = type;
}

function setTodayStatus(message, type = "info") {
  bindElements();
  if (!el.todayStatusBox) return;
  el.todayStatusBox.textContent = message;
  el.todayStatusBox.dataset.statusType = type;
}

function setGpsStatus(message, type = "info") {
  bindElements();
  if (!el.gpsStatusBox) {
    setGlobalStatus(message, type);
    return;
  }
  el.gpsStatusBox.textContent = message;
  el.gpsStatusBox.dataset.statusType = type;
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTimeIndonesian(isoOrDateString) {
  if (!isoOrDateString) return "-";
  const dateObj = new Date(isoOrDateString);
  if (Number.isNaN(dateObj.getTime())) return String(isoOrDateString);
  return dateObj.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function getSelectedEmployee() {
  bindElements();
  const empId = el.employeeSelect?.value;
  if (!empId) return null;
  return employeesMap.get(String(empId)) || null;
}

function getOfficeConfigForEmployee(emp) {
  return {
    office_name: emp?.office_name || DEFAULT_OFFICE.office_name,
    office_lat:
      emp?.office_lat !== null && emp?.office_lat !== undefined
        ? Number(emp.office_lat)
        : DEFAULT_OFFICE.office_lat,
    office_lng:
      emp?.office_lng !== null && emp?.office_lng !== undefined
        ? Number(emp.office_lng)
        : DEFAULT_OFFICE.office_lng,
    radius_meters:
      emp?.radius_meters !== null && emp?.radius_meters !== undefined
        ? Number(emp.radius_meters)
        : DEFAULT_OFFICE.radius_meters,
  };
}

function getNextAttendanceAction() {
  const alreadyClockedIn = Boolean(todayAttendanceRow?.clock_in_at);
  const alreadyClockedOut = Boolean(todayAttendanceRow?.clock_out_at);

  if (!alreadyClockedIn) return "clock_in";
  if (!alreadyClockedOut) return "clock_out";
  return "completed";
}

function updateActionButtons() {
  bindElements();
  const emp = getSelectedEmployee();
  const hasEmp = Boolean(emp);
  const hasGps = Boolean(currentGps);
  const hasSelfie = Boolean(compressedSelfieBlob);
  const nextAction = getNextAttendanceAction();

  if (el.btnClockIn) {
    el.btnClockIn.disabled = !(hasEmp && hasGps && hasSelfie && nextAction === "clock_in");
  }
  if (el.btnClockOut) {
    el.btnClockOut.disabled = !(hasEmp && hasGps && hasSelfie && nextAction === "clock_out");
  }
  if (el.btnSubmit) {
    const canSubmit = hasEmp && hasGps && hasSelfie && nextAction !== "completed";
    el.btnSubmit.disabled = !canSubmit;
    if (nextAction === "clock_in") {
      el.btnSubmit.textContent = "Kirim Absen Masuk";
    } else if (nextAction === "clock_out") {
      el.btnSubmit.textContent = "Kirim Absen Pulang";
    } else {
      el.btnSubmit.textContent = "Presensi Hari Ini Lengkap";
    }
  }
}

async function loadEmployees() {
  if (!supabaseClient) return;
  bindElements();
  setGlobalStatus("Memuat daftar karyawan...", "info");
  try {
    const { data, error } = await supabaseClient
      .from("employees")
      .select(
        "id, employee_code, full_name, office_name, office_lat, office_lng, radius_meters"
      )
      .eq("is_active", true)
      .order("employee_code", { ascending: true });

    if (error) throw error;

    employeesMap.clear();
    if (el.employeeSelect) {
      el.employeeSelect.innerHTML = `<option value="">-- Pilih Nama Karyawan --</option>`;
      for (const emp of data || []) {
        const key = String(emp.id);
        employeesMap.set(key, emp);
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = `${emp.employee_code ? emp.employee_code + " - " : ""}${emp.full_name}`;
        el.employeeSelect.appendChild(opt);
      }
    }

    const savedId = localStorage.getItem(LAST_EMP_STORAGE_KEY);
    if (savedId && employeesMap.has(savedId) && el.employeeSelect) {
      el.employeeSelect.value = savedId;
    }

    await onEmployeeChange();
    setGlobalStatus(`Berhasil memuat ${employeesMap.size} karyawan aktif.`, "success");
  } catch (err) {
    console.error("loadEmployees error:", err);
    setGlobalStatus(`Gagal memuat karyawan: ${err.message}`, "error");
  }
}

async function onEmployeeChange() {
  bindElements();
  const emp = getSelectedEmployee();
  todayAttendanceRow = null;

  if (!emp) {
    if (el.employeeInfo) el.employeeInfo.textContent = "";
    setTodayStatus("Pilih nama karyawan untuk melihat status presensi hari ini.", "info");
    updateActionButtons();
    return;
  }

  localStorage.setItem(LAST_EMP_STORAGE_KEY, String(emp.id));
  const office = getOfficeConfigForEmployee(emp);
  if (el.employeeInfo) {
    el.employeeInfo.textContent = `${emp.full_name} (${emp.employee_code || "-"}) • Lokasi: ${office.office_name} • Radius: ${office.radius_meters}m`;
  }

  if (currentGps) {
    evaluateGpsAgainstOffice(currentGps, emp);
  }

  await loadTodayAttendance(emp);
  updateActionButtons();
}

async function loadTodayAttendance(emp) {
  if (!supabaseClient) return;
  const todayStr = getTodayDateString();
  setTodayStatus(`Memeriksa status presensi tanggal ${todayStr}...`, "info");

  try {
    const { data, error } = await supabaseClient
      .from("attendance_logs")
      .select("*")
      .eq("employee_id", emp.id)
      .eq("work_date", todayStr)
      .maybeSingle();

    if (error) throw error;

    todayAttendanceRow = data || null;

    if (!todayAttendanceRow) {
      setTodayStatus(
        `Tanggal ${todayStr}: Belum ada catatan absen masuk untuk ${emp.full_name}.`,
        "info"
      );
    } else if (todayAttendanceRow.clock_in_at && !todayAttendanceRow.clock_out_at) {
      setTodayStatus(
        `Tanggal ${todayStr}: Sudah Absen Masuk pukul ${formatTimeIndonesian(todayAttendanceRow.clock_in_at)} (Status: ${todayAttendanceRow.status_in || "-"}). Belum Absen Pulang.`,
        "success"
      );
    } else {
      setTodayStatus(
        `Tanggal ${todayStr}: Lengkap — Masuk pukul ${formatTimeIndonesian(todayAttendanceRow.clock_in_at)} (${todayAttendanceRow.status_in || "-"}) | Pulang pukul ${formatTimeIndonesian(todayAttendanceRow.clock_out_at)} (${todayAttendanceRow.status_out || "-"}).`,
        "success"
      );
    }
  } catch (err) {
    console.error("loadTodayAttendance error:", err);
    setTodayStatus(
      `Gagal memeriksa status hari ini: ${err.message || JSON.stringify(err)}`,
      "error"
    );
  }
}

function evaluateGpsAgainstOffice(gpsData, emp) {
  const office = getOfficeConfigForEmployee(emp || getSelectedEmployee());
  const distanceMeters = haversineMeters(
    gpsData.lat,
    gpsData.lng,
    office.office_lat,
    office.office_lng
  );
  const isWithin = distanceMeters <= office.radius_meters;
  const statusLabel = isWithin ? "valid" : "out_of_radius";
  const statusText = isWithin ? "Dalam Radius" : "Di Luar Radius";

  currentGps = {
    ...gpsData,
    distance_meters: Number(distanceMeters.toFixed(2)),
    radius_status: statusLabel,
  };

  setGpsStatus(
    `GPS: ${gpsData.lat.toFixed(6)}, ${gpsData.lng.toFixed(6)} (±${Math.round(gpsData.accuracy)}m) • Jarak: ${currentGps.distance_meters}m dari ${office.office_name} (batas ${office.radius_meters}m) • ${statusText} [${statusLabel}]`,
    isWithin ? "success" : "warning"
  );
}

function handleCheckGps() {
  bindElements();

  if (
    !window.isSecureContext &&
    location.hostname !== "localhost" &&
    location.hostname !== "127.0.0.1"
  ) {
    setGpsStatus("Akses GPS membutuhkan koneksi HTTPS yang aman.", "error");
    return;
  }

  if (!("geolocation" in navigator)) {
    setGpsStatus("Browser tidak mendukung Geolocation.", "error");
    return;
  }

  const emp = getSelectedEmployee();
  if (!emp && employeesMap.size > 0) {
    setGpsStatus("Pilih nama karyawan terlebih dahulu sebelum cek GPS.", "warning");
    return;
  }

  setGpsStatus("Meminta izin & mengambil koordinat GPS...", "info");

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      evaluateGpsAgainstOffice(
        {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          checked_at: new Date().toISOString(),
        },
        emp
      );
      updateActionButtons();
    },
    (err) => {
      console.error("GPS error:", err);
      const reason =
        err.code === 1
          ? "Izin lokasi ditolak di browser atau perangkat."
          : err.code === 2
          ? "Lokasi tidak tersedia saat ini."
          : err.code === 3
          ? "Waktu tunggu GPS habis (timeout). Coba lagi."
          : err.message;
      setGpsStatus(`Gagal mengambil lokasi GPS: ${reason}`, "error");
      updateActionButtons();
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    }
  );
}

function compressImageFile(file, maxWidth = 800, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error("Gagal membaca file foto selfie."));

    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Gagal mengompresi foto selfie."));
            return;
          }
          resolve(blob);
        },
        "image/jpeg",
        quality
      );
    };

    img.onerror = () => reject(new Error("Format gambar tidak valid."));
    reader.readAsDataURL(file);
  });
}

async function handleSelfieChange(event) {
  bindElements();
  const file = event.target?.files?.[0];
  if (!file) {
    compressedSelfieBlob = null;
    if (el.selfieMeta) el.selfieMeta.textContent = "";
    updateActionButtons();
    return;
  }

  try {
    setGlobalStatus("Mengompresi foto selfie...", "info");
    const blob = await compressImageFile(file, 800, 0.72);
    compressedSelfieBlob = blob;

    if (compressedSelfiePreviewUrl) {
      URL.revokeObjectURL(compressedSelfiePreviewUrl);
    }
    compressedSelfiePreviewUrl = URL.createObjectURL(blob);

    if (el.selfiePreview) {
      el.selfiePreview.src = compressedSelfiePreviewUrl;
      el.selfiePreview.style.display = "block";
    }
    if (el.selfieMeta) {
      const kb = (blob.size / 1024).toFixed(1);
      el.selfieMeta.textContent = `Foto siap diunggah (${kb} KB, JPEG)`;
    }
    setGlobalStatus("Foto selfie siap.", "success");
  } catch (err) {
    console.error("Selfie compression error:", err);
    compressedSelfieBlob = null;
    setGlobalStatus(err.message, "error");
  } finally {
    updateActionButtons();
  }
}

async function uploadSelfieToStorage(emp, type) {
  const todayStr = getTodayDateString();
  const codePart = (emp.employee_code || String(emp.id)).replace(/[^a-zA-Z0-9_-]/g, "_");
  const fileName = type === "in" ? "in.jpg" : "out.jpg";
  const storagePath = `${todayStr}/${codePart}/${fileName}`;

  const { error: uploadError } = await supabaseClient.storage
    .from(BUCKET_NAME)
    .upload(storagePath, compressedSelfieBlob, {
      contentType: "image/jpeg",
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Upload ke bucket "${BUCKET_NAME}" gagal: ${uploadError.message}`);
  }

  return storagePath;
}

function resetSelfieInputAfterSubmit() {
  bindElements();
  compressedSelfieBlob = null;
  if (el.selfieInput) el.selfieInput.value = "";
  if (el.selfieMeta) el.selfieMeta.textContent = "";
}

async function handleClockIn() {
  bindElements();
  const emp = getSelectedEmployee();
  if (!emp || !currentGps || !compressedSelfieBlob) {
    setGlobalStatus(
      "Lengkapi pilihan karyawan, cek GPS, dan foto selfie sebelum Absen Masuk.",
      "warning"
    );
    return;
  }

  const nowIso = new Date().toISOString();
  const todayStr = getTodayDateString();
  const statusIn = currentGps.radius_status === "valid" ? "hadir" : "luar_radius";

  try {
    setGlobalStatus("Mengunggah foto selfie absen masuk...", "info");
    const selfiePath = await uploadSelfieToStorage(emp, "in");

    setGlobalStatus("Menyimpan catatan absen masuk...", "info");
    const payload = {
      employee_id: emp.id,
      work_date: todayStr,
      clock_in_at: nowIso,
      status_in: statusIn,
      clock_in_lat: currentGps.lat,
      clock_in_lng: currentGps.lng,
      clock_in_accuracy: currentGps.accuracy,
      clock_in_distance_m: currentGps.distance_meters,
      clock_in_selfie_path: selfiePath,
    };

    const { data, error } = await supabaseClient
      .from("attendance_logs")
      .insert(payload)
      .select("*")
      .single();

    if (error) throw error;

    todayAttendanceRow = data;
    resetSelfieInputAfterSubmit();
    await loadTodayAttendance(emp);
    updateActionButtons();
    setGlobalStatus(`Absen masuk berhasil dicatat pukul ${formatTimeIndonesian(nowIso)}.`, "success");
  } catch (err) {
    console.error("handleClockIn error:", err);
    setGlobalStatus(`Gagal absen masuk: ${err.message || JSON.stringify(err)}`, "error");
  }
}

async function handleClockOut() {
  bindElements();
  const emp = getSelectedEmployee();
  if (!emp || !currentGps || !compressedSelfieBlob || !todayAttendanceRow?.id) {
    setGlobalStatus(
      "Lengkapi pilihan karyawan, cek GPS, dan foto selfie sebelum Absen Pulang.",
      "warning"
    );
    return;
  }

  const nowIso = new Date().toISOString();
  const statusOut = currentGps.radius_status === "valid" ? "pulang" : "luar_radius";

  try {
    setGlobalStatus("Mengunggah foto selfie absen pulang...", "info");
    const selfiePath = await uploadSelfieToStorage(emp, "out");

    setGlobalStatus("Menyimpan catatan absen pulang...", "info");
    const payload = {
      clock_out_at: nowIso,
      status_out: statusOut,
      clock_out_lat: currentGps.lat,
      clock_out_lng: currentGps.lng,
      clock_out_accuracy: currentGps.accuracy,
      clock_out_distance_m: currentGps.distance_meters,
      clock_out_selfie_path: selfiePath,
    };

    const { data, error } = await supabaseClient
      .from("attendance_logs")
      .update(payload)
      .eq("id", todayAttendanceRow.id)
      .select("*")
      .single();

    if (error) throw error;

    todayAttendanceRow = data;
    resetSelfieInputAfterSubmit();
    await loadTodayAttendance(emp);
    updateActionButtons();
    setGlobalStatus(`Absen pulang berhasil dicatat pukul ${formatTimeIndonesian(nowIso)}.`, "success");
  } catch (err) {
    console.error("handleClockOut error:", err);
    setGlobalStatus(`Gagal absen pulang: ${err.message || JSON.stringify(err)}`, "error");
  }
}

async function handleSubmitAttendance() {
  const nextAction = getNextAttendanceAction();
  if (nextAction === "clock_in") {
    await handleClockIn();
  } else if (nextAction === "clock_out") {
    await handleClockOut();
  } else {
    setGlobalStatus("Presensi masuk dan pulang hari ini sudah tercatat.", "info");
  }
}

function attachListeners() {
  bindElements();
  if (listenersAttached) return;

  if (el.employeeSelect) {
    el.employeeSelect.addEventListener("change", onEmployeeChange);
  }
  if (el.btnCheckGps) {
    el.btnCheckGps.addEventListener("click", handleCheckGps);
  }
  if (el.selfieInput) {
    el.selfieInput.addEventListener("change", handleSelfieChange);
  }
  if (el.btnClockIn) {
    el.btnClockIn.addEventListener("click", handleClockIn);
  }
  if (el.btnClockOut) {
    el.btnClockOut.addEventListener("click", handleClockOut);
  }
  if (el.btnSubmit) {
    el.btnSubmit.addEventListener("click", handleSubmitAttendance);
  }

  listenersAttached = true;
}

function initSupabaseClient() {
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    setGlobalStatus("SDK Supabase tidak termuat. Periksa koneksi atau tag <script>.", "error");
    return false;
  }
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return true;
}

async function initApp() {
  bindElements();
  attachListeners();
  updateActionButtons();

  if (!initSupabaseClient()) return;
  await loadEmployees();
}

document.addEventListener("DOMContentLoaded", () => {
  initApp();
});
