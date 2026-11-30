-- Migrasi 0015: Dungeon Mingguan "Gua Kegelapan" (owner 2026-11-30).
-- Peta ke-6 khusus perang, buka tiap akhir pekan (Sabtu 00:00 –
-- Minggu 23:59 WITA). Satu baris per pemain per minggu: pasukan
-- yang dikirim ke dungeon + kill minggu itu. week_start = Sabtu
-- 00:00 WITA minggu itu. is_holder = menempati saat ini (maks 1
-- per minggu — dijaga kode, bukan constraint, karena holder bisa
-- berpindah tiap ada challenge yang menang).
--   attack/defense: jumlah Drone Serbu / Perisai yang TERDEPLOY
--     (sudah keluar dari camp — tidak menjaga markas).
--   kills: total kill minggu itu (korban musuh yang dibuat).
-- Settlement MALAS (tanpa cron): saat getGameState/action dungeon
-- pertama kali dipanggil setelah jendela berakhir, minggu lalu
-- diselesaikan — hadiah dibayar, pasukan pulang, BARIS DIHAPUS.
-- Jadi minggu baru selalu mulai bersih (kill + penempati reset).
-- HARUS dijalankan di Neon SEBELUM push (loadPlayer tidak menyentuh
-- tabel ini, tapi semua action dungeon membacanya).
CREATE TABLE IF NOT EXISTS dungeon_deployment (
  player_id INTEGER NOT NULL REFERENCES player(id),
  week_start TIMESTAMPTZ NOT NULL,
  attack INTEGER NOT NULL DEFAULT 0,
  defense INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  is_holder BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (player_id, week_start)
);
CREATE INDEX IF NOT EXISTS dungeon_deployment_week_idx
  ON dungeon_deployment (week_start, is_holder);
