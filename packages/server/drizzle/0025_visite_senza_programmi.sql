-- Visite notturne dei programmi automatici dei motori di ricerca (dispositivo «altro», tra mezzanotte e le 6), registrate prima del filtro del 27.12.2026.
DELETE FROM "site_visits" WHERE "device" = 'altro' AND "hour" < 6 AND "day" <= '2026-12-27';
