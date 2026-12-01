-- Migrasi 0020: penanda pengumuman channel WD (owner 2026-12-01).
-- channel_announced_at = kapan WD ini BERHASIL diumumkan ke channel
-- @astra_mining_gram. Satu WD hanya boleh diumumkan SEKALI: klaim
-- atomik (UPDATE ... WHERE channel_announced_at IS NULL) di
-- announceWdPaidToChannel mencegah double-post dari dua retry
-- bersamaan / klik ganda tombol "Kirim ke channel". Gagal posting
-- TIDAK menandai (flag dilepas lagi / tetap NULL) sehingga kirim
-- ulang tetap bisa dilakukan setelah bot jadi admin channel.
ALTER TABLE wd_requests ADD COLUMN IF NOT EXISTS channel_announced_at TIMESTAMPTZ;
