-- Migrasi 0016: Penjaga Gua dungeon (owner 2026-11-30).
-- Dungeon kosong di awal minggu kini DIJAGA Penjaga Gua (monster NPC,
-- kekuatan 50, hanya bertahan) — deploy pertama tidak lagi langsung
-- menempati; pemain harus mengalahkan penjaga dulu (dungeonChallenge
-- tanpa holder). Satu baris per minggu: apakah penjaga minggu itu
-- sudah kalah. Penjaga TIDAK kembali: kalau penempati menarik semua
-- pasukan, dungeon kosong TANPA penjaga (penjaga sudah kalah minggu
-- itu) dan deploy berikutnya langsung menempati.
-- week_start = Sabtu 00:00 WITA minggu itu (sama seperti
-- dungeon_deployment). Baris DIHAPUS saat settlement minggu itu —
-- minggu baru mulai dengan penjaga hidup lagi.
-- HARUS dijalankan di Neon SEBELUM push (getGameState + action
-- dungeon membaca tabel ini; bila belum ada, kode fail-closed dan
-- penjaga dianggap masih hidup).
CREATE TABLE IF NOT EXISTS dungeon_week (
  week_start TIMESTAMPTZ NOT NULL PRIMARY KEY,
  guardian_defeated BOOLEAN NOT NULL DEFAULT FALSE
);
