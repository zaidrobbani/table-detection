/**
 * Pemantau folder Drive eksperimen -> picu GitHub Action "Sinkron data Drive".
 *
 * Jalan di Google Apps Script (akun Google kamu), bukan di GitHub, jadi
 * pengecekan berkala tidak memakai kuota GitHub. GitHub baru dipanggil saat
 * ada berkas baru/berubah, dan setelah upload berhenti JEDA_TENANG_MENIT menit
 * (supaya upload beberapa berkas sekaligus cukup memicu satu kali).
 *
 * Pasang sekali:
 *   1. script.google.com -> Proyek baru -> tempel seluruh isi berkas ini.
 *   2. Setelan proyek -> Properti skrip -> tambah GITHUB_TOKEN
 *      (fine-grained token, hanya repo table-detection, izin Contents: Read and write).
 *   3. Pilih fungsi pasangPemicu -> Jalankan -> izinkan akses.
 *   4. Pilih fungsi sinkronSekarang -> Jalankan, untuk sinkron pertama.
 */

const FOLDER = {
  B: "1BBajzVYl3D_2k0J6_yK2s6GvrDqrSKef", // 4. DL/MobileNetV2_P0
  C: "13trkFxx10W8vt-N-oBUaX8ZcvRnALNtO", // 4. DL/MobileNetV2_P1
};
const REPO = "zaidrobbani/table-detection";
const EKSTENSI = /\.(csv|json|png|jpe?g|webp)$/i;
const INTERVAL_MENIT = 10;
const JEDA_TENANG_MENIT = 5;

/** Dipanggil pemicu waktu. Kirim ke GitHub hanya bila ada perubahan. */
function periksaDrive() {
  const props = PropertiesService.getScriptProperties();
  const files = kumpulkanBerkas_();
  const sidik = sidikJari_(files);
  if (sidik === props.getProperty("SIDIK_TERAKHIR")) return;

  const terbaru = Math.max(...files.map((f) => Date.parse(f.modified)));
  if (Date.now() - terbaru < JEDA_TENANG_MENIT * 60 * 1000) {
    console.log("Ada perubahan, menunggu upload selesai.");
    return;
  }
  kirimKeGitHub_(files);
  props.setProperty("SIDIK_TERAKHIR", sidik);
}

/** Jalankan manual untuk memaksa sinkron sekarang. */
function sinkronSekarang() {
  const files = kumpulkanBerkas_();
  kirimKeGitHub_(files);
  PropertiesService.getScriptProperties().setProperty(
    "SIDIK_TERAKHIR",
    sidikJari_(files),
  );
}

/** Jalankan sekali untuk memasang pengecekan tiap INTERVAL_MENIT menit. */
function pasangPemicu() {
  for (const t of ScriptApp.getProjectTriggers()) {
    if (t.getHandlerFunction() === "periksaDrive") ScriptApp.deleteTrigger(t);
  }
  ScriptApp.newTrigger("periksaDrive")
    .timeBased()
    .everyMinutes(INTERVAL_MENIT)
    .create();
  console.log(`Pemicu terpasang: tiap ${INTERVAL_MENIT} menit.`);
}

function kumpulkanBerkas_() {
  const files = [];
  for (const [folder, id] of Object.entries(FOLDER)) {
    const it = DriveApp.getFolderById(id).getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (f.isTrashed() || !EKSTENSI.test(f.getName())) continue;
      files.push({
        folder,
        id: f.getId(),
        name: f.getName(),
        modified: f.getLastUpdated().toISOString(),
      });
    }
  }
  if (files.length === 0) throw new Error("Folder Drive kosong atau tidak terbaca.");
  return files;
}

function sidikJari_(files) {
  const teks = files
    .map((f) => `${f.folder}/${f.name}/${f.id}/${f.modified}`)
    .sort()
    .join("\n");
  return Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, teks),
  );
}

function kirimKeGitHub_(files) {
  const token =
    PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  if (!token) throw new Error("Properti skrip GITHUB_TOKEN belum diisi.");
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/dispatches`, {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
    },
    payload: JSON.stringify({
      event_type: "drive-data-updated",
      client_payload: { files },
    }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 204) {
    throw new Error(
      `GitHub menolak (${res.getResponseCode()}): ${res.getContentText()}`,
    );
  }
  console.log(`Terkirim ke GitHub: ${files.length} berkas.`);
}
