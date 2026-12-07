/**
 * Unduh berkas eksperimen dari Google Drive ke repo.
 *
 * Jalankan: bun run sync:drive <manifest.json>
 *
 * Manifest dikirim oleh Apps Script (scripts/drive-watcher.gs) lewat
 * repository_dispatch, bentuknya:
 *   { "files": [{ "folder": "B" | "C", "id": "...", "name": "x.csv", "modified": "ISO" }] }
 *
 * Folder Drive dibagikan "siapa saja yang memiliki link", jadi berkas diunduh
 * tanpa API key. Tujuan:
 *   *.csv, *.json          -> scripts/source/<folder>/
 *   *.png, *.jpg, *.webp   -> public/figures/<folder>/
 *
 * Berkas yang dihapus di Drive tidak ikut dihapus di repo (sengaja, supaya
 * manifest yang tidak lengkap tidak mengosongkan data).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const FOLDER_SAH = new Set(["B", "C"]);
const NAMA_SAH = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(csv|json|png|jpe?g|webp)$/i;
const ID_SAH = /^[A-Za-z0-9_-]{10,}$/;
const UKURAN_MAKS = 20 * 1024 * 1024;

interface BerkasDrive {
  folder: string;
  id: string;
  name: string;
  modified?: string;
}

const tujuan = (b: BerkasDrive) =>
  /\.(csv|json)$/i.test(b.name)
    ? join(ROOT, "scripts", "source", b.folder, b.name)
    : join(ROOT, "public", "figures", b.folder, b.name);

/** Tolak isi yang jelas bukan berkas data (mis. halaman login/peringatan Drive). */
const periksaIsi = (b: BerkasDrive, isi: Buffer) => {
  if (isi.length === 0) throw new Error(`${b.name}: berkas kosong`);
  if (isi.length > UKURAN_MAKS) throw new Error(`${b.name}: lebih dari 20 MB`);
  const awal = isi.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (awal.startsWith("<!doctype") || awal.startsWith("<html")) {
    throw new Error(
      `${b.name}: Drive mengembalikan HTML, cek apakah folder masih dibagikan lewat link`,
    );
  }
  if (/\.png$/i.test(b.name) && isi.readUInt32BE(0) !== 0x89504e47) {
    throw new Error(`${b.name}: bukan PNG yang valid`);
  }
  if (/\.json$/i.test(b.name)) JSON.parse(isi.toString("utf8"));
};

const unduh = async (b: BerkasDrive): Promise<Buffer> => {
  const url = `https://drive.usercontent.google.com/download?id=${b.id}&export=download`;
  for (let coba = 1; ; coba += 1) {
    const res = await fetch(url, { redirect: "follow" });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (coba >= 3) throw new Error(`${b.name}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * coba));
  }
};

const bacaManifest = (path: string): BerkasDrive[] => {
  const data = JSON.parse(readFileSync(path, "utf8")) as { files?: unknown };
  if (!Array.isArray(data.files) || data.files.length === 0) {
    throw new Error("Manifest tidak berisi daftar files");
  }
  const sah: BerkasDrive[] = [];
  for (const f of data.files as BerkasDrive[]) {
    if (!FOLDER_SAH.has(f.folder) || !ID_SAH.test(f.id ?? "")) {
      throw new Error(`Entri manifest tidak sah: ${JSON.stringify(f)}`);
    }
    if (!NAMA_SAH.test(f.name ?? "")) {
      console.log(
        `  lewati ${f.folder}/${f.name} (jenis berkas tidak dipakai)`,
      );
      continue;
    }
    sah.push(f);
  }
  // Nama ganda di satu folder (mis. upload "simpan keduanya"): ambil yang terbaru.
  const terbaru = new Map<string, BerkasDrive>();
  for (const f of sah) {
    const kunci = `${f.folder}/${f.name}`;
    const lama = terbaru.get(kunci);
    if (!lama || (f.modified ?? "") > (lama.modified ?? "")) {
      terbaru.set(kunci, f);
    }
  }
  return [...terbaru.values()];
};

const main = async () => {
  const path = process.argv[2];
  if (!path) throw new Error("Pakai: bun run sync:drive <manifest.json>");
  const daftar = bacaManifest(path);
  console.log(`Sinkron ${daftar.length} berkas dari Drive ...`);

  // Unduh dan periksa semuanya dulu; tulis hanya bila semuanya lolos.
  const hasil = await Promise.all(
    daftar.map(async (b) => {
      const isi = await unduh(b);
      periksaIsi(b, isi);
      return { b, isi };
    }),
  );

  let berubah = 0;
  for (const { b, isi } of hasil) {
    const ke = tujuan(b);
    if (existsSync(ke) && readFileSync(ke).equals(isi)) continue;
    mkdirSync(join(ke, ".."), { recursive: true });
    writeFileSync(ke, isi);
    berubah += 1;
    console.log(`  tulis ${relative(ROOT, ke)}`);
  }
  console.log(`Selesai: ${berubah} berkas baru/berubah.`);
};

await main();
