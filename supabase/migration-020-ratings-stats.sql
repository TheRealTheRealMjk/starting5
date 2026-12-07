-- Aggiornamento del 07/12/2026: voci della valutazione di ogni partita (scheda giocatore nelle Statistiche). Esegui questo file nel SQL Editor,
-- poi ripubblica la Edge Function sync: riempie le partite già giocate 15 alla volta, a ogni import.
alter table public.ratings add column stats jsonb; -- voci della valutazione dal tabellino Lega (chiavi come l'API) + home: giocava in casa
