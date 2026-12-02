-- =====================================================================
-- Psy0 Cup : schéma Supabase
-- À coller tel quel dans Supabase > SQL Editor > New query > Run.
-- =====================================================================

-- ---------- Profils (un par compte) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  pseudo      text not null unique check (char_length(pseudo) between 2 and 24),
  created_at  timestamptz not null default now()
);

alter table public.profiles add column if not exists avatar_url text;

-- Crée le profil automatiquement à l'inscription (pseudo passé dans les metadata).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, pseudo)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'pseudo'), ''), 'pilote-' || substr(new.id::text, 1, 6))
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Réglages de la compétition (une seule ligne) ----------
create table if not exists public.competition (
  id        int primary key default 1 check (id = 1),
  open_at   timestamptz not null,
  close_at  timestamptz not null
);
insert into public.competition (id, open_at, close_at)
values (1, '2026-12-02 18:00:00+01', '2026-12-13 12:00:00+01')
on conflict (id) do update set open_at = excluded.open_at, close_at = excluded.close_at;

-- ---------- Exercices ----------
-- Les 14 tests que Pilotest liste pour le psy0 cadets Air France (relevé du 2 décembre 2026).
-- L'id est le nom du test dans l'adresse pilotest.com/fr/tests/<id>.
-- Chaque test Pilotest se termine sur un pourcentage de réussite et une classe Stanine (1 à 9) :
-- c'est le pourcentage qui sert de score. class7 = % qu'il fallait pour la classe 7 à cette date.
create table if not exists public.exercises (
  id                text primary key,
  name              text not null,
  unit              text not null default '%',
  higher_is_better  boolean not null default true,
  position          int not null default 0
);
alter table public.exercises add column if not exists category text;
alter table public.exercises add column if not exists tip      text;
alter table public.exercises add column if not exists class7   numeric;

-- Retire les anciens exos provisoires si une première version du schéma a déjà été lancée.
delete from public.exercises where id in ('culture','anglais','calcul','raisonnement','hanoi','memoire','attention','spatial');

insert into public.exercises (id, name, unit, higher_is_better, position, category, class7, tip) values
  ('dominos', 'Dominos', '%', true, 1, 'Logique', null,
   'Teste d''abord les lois simples : somme constante des deux demis, +1 ou -1 sur chaque demi, alternance une case sur deux. Tout se compte en boucle de 0 à 6 (après 6 on revient à 0). 20 questions en 10 min : au-delà de 40 s sur une question, passe.'),
  ('grille_calculs', 'Grilles de calculs', '%', true, 2, 'Numérique', 79,
   'Entre 0 et 4 calculs faux par grille. Vérifie d''abord le chiffre des unités puis l''ordre de grandeur : ça démasque la plupart des faux sans poser le calcul. Ne coche que ce dont tu es sûr.'),
  ('pair_ou_impair', 'Pair ou impair', '%', true, 3, 'Numérique', 85,
   'Avant chaque clic, cherche le plus petit nombre de la bonne parité juste au-dessus du précédent. Garde un rythme régulier : une erreur coûte plus cher qu''une seconde de réflexion.'),
  ('airways', 'Airways', '%', true, 4, 'Attention', 86,
   'Garde un œil sur les compteurs de zone grise : jamais plus de 4 avions, ni plus de 2 bleus par groupe de 6 lignes. Chaque déroutement compte contre toi, donc déroute le moins possible et anticipe deux coups à l''avance.'),
  ('formes', 'Formes et couleurs', '%', true, 5, 'Attention', 86,
   'Au début de chaque partie, formule les deux règles dans ta tête : premier critère pour la famille, second pour la réponse. Quand le rythme accélère, c''est là qu''on lâche la règle : reste dessus.'),
  ('m2back_color', 'Memory 2 Back couleurs', '%', true, 6, 'Mémoire', 82,
   'Le piège, c''est la couleur qui vient de disparaître : compare toujours avec celle d''avant. Répète en boucle les deux dernières couleurs. Ne laisse jamais passer sans répondre, une absence compte comme une erreur.'),
  ('psychomot0', 'Psychomoteur psy0 AF cadet', '%', true, 7, 'Psychomoteur', 94,
   'Trois tâches de même poids : suivre le cercle aux flèches, Espace quand les deux formes sont identiques, F quand le calcul entouré est faux. Regard au centre du cercle, les calculs en vision périphérique. La classe 7 demande environ 94 % : chaque oubli se paie.'),
  ('billes', 'Billes', '%', true, 8, 'Spatial', 86,
   'On cherche le nombre minimum de déplacements. Commence par la bille qui doit finir tout en bas de son tube d''arrivée et remonte. Libère d''abord ce qui bloque, sans déplacement inutile.'),
  ('cubes_psy0', 'Cubes 2D/3D - psy0 Air France', '%', true, 9, 'Spatial', 93,
   'Prends une face repère et trouve ses 4 voisines : sur un patron, deux faces séparées par une seule autre face sont opposées et ne se touchent jamais. Vérifie le sens des motifs le long des arêtes communes.'),
  ('formes_glissees2', 'Formes glissées - II', '%', true, 10, 'Spatial', 64,
   'Règles de superposition : marine + marine = marine, marine + gris = gris, gris + gris = marine. Pose d''abord la forme la plus grande ou la plus contraignante, puis ajuste avec les petites. La version 2026 fait beaucoup se chevaucher les formes.'),
  ('objets3d', 'Objets 3D', '%', true, 11, 'Spatial', 88,
   'Choisis un objet repère et demande-toi ce qui est devant, derrière, à gauche, à droite. Élimine d''abord les points de vue incompatibles avec un seul détail, il en reste vite deux.'),
  ('boxes', 'Boîtes à mots', '%', true, 12, 'Verbal', 90,
   'Mémorise le thème de chaque boîte avant le premier mot. Le mot ne reste que quelques instants : classe-le au premier réflexe, sans revenir dessus.'),
  ('english', 'Anglais présélection cadets Air France', '%', true, 13, 'Anglais', 77,
   '15 s par question sur Pilotest : réponds à l''instinct. Révise articles (dont l''absence d''article), prépositions, present perfect contre prétérit et faux amis. À la vraie présélection récente, l''épreuve ressemble plutôt à une compréhension écrite : lis les questions avant le texte.'),
  ('culture_generale_aero_cadet_air_france', 'Culture aéronautique psy0 cadets Air France', '%', true, 14, 'Culture aéro', 77,
   '20 s par question et pas de point négatif annoncé : réponds toujours. Révise la flotte Air France et Transavia, les hubs, l''histoire de la compagnie et les bases (moteurs, instruments, météo). À l''entraînement, coche l''affichage des corrections.')
on conflict (id) do update set
  name = excluded.name, unit = excluded.unit, higher_is_better = excluded.higher_is_better,
  position = excluded.position, category = excluded.category, class7 = excluded.class7, tip = excluded.tip;

-- ---------- Meilleurs résultats validés (un par joueur et par exo) ----------
create table if not exists public.results (
  user_id      uuid not null references public.profiles(id) on delete cascade,
  exercise_id  text not null references public.exercises(id) on delete cascade,
  score        numeric not null,
  proof_path   text not null,
  image_hash   text not null,
  verdict      text,
  updated_at   timestamptz not null default now(),
  primary key (user_id, exercise_id)
);

-- ---------- Historique de tous les envois (acceptés ou refusés) ----------
create table if not exists public.attempts (
  id           bigserial primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  exercise_id  text not null references public.exercises(id) on delete cascade,
  declared     numeric not null,
  read_score   numeric,
  accepted     boolean not null,
  reason       text,
  image_hash   text not null,
  created_at   timestamptz not null default now()
);
create index if not exists attempts_hash_idx on public.attempts (image_hash);
create index if not exists attempts_user_idx on public.attempts (user_id, created_at desc);

-- ---------- Sécurité (Row Level Security) ----------
-- Tout le monde lit le classement. Personne n'écrit les scores depuis le navigateur :
-- seule la fonction serveur "validate" (clé service_role) peut le faire.
alter table public.profiles    enable row level security;
alter table public.competition enable row level security;
alter table public.exercises   enable row level security;
alter table public.results     enable row level security;
alter table public.attempts    enable row level security;

drop policy if exists "profiles lisibles"        on public.profiles;
drop policy if exists "profil modifiable par soi" on public.profiles;
drop policy if exists "competition lisible"      on public.competition;
drop policy if exists "exercices lisibles"       on public.exercises;
drop policy if exists "resultats lisibles"       on public.results;
drop policy if exists "mes envois"               on public.attempts;

create policy "profiles lisibles"         on public.profiles    for select using (true);
create policy "profil modifiable par soi" on public.profiles    for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "competition lisible"       on public.competition for select using (true);
create policy "exercices lisibles"        on public.exercises   for select using (true);
create policy "resultats lisibles"        on public.results     for select using (true);
create policy "mes envois"                on public.attempts    for select using (auth.uid() = user_id);

-- ---------- Droits d'accès aux tables ----------
-- Les projets récents ne donnent plus ces droits par défaut : sans eux, le site ne lit rien.
-- Les règles RLS ci-dessus restent appliquées par-dessus.
grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.competition, public.exercises, public.results to anon, authenticated;
grant update (pseudo, avatar_url) on public.profiles to authenticated;
grant select on public.attempts to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------- Temps réel : le classement se met à jour tout seul ----------
do $$ begin
  begin alter publication supabase_realtime add table public.results;  exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when duplicate_object then null; end;
end $$;

-- ---------- Stockage des captures ----------
-- Bucket public en lecture (pour voir les preuves), écriture réservée au serveur.
insert into storage.buckets (id, name, public)
values ('proofs', 'proofs', true)
on conflict (id) do nothing;

-- ---------- Photos de profil ----------
-- Bucket public en lecture ; chacun n'écrit que dans son propre dossier <son id>/.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "avatar : envoyer le sien"   on storage.objects;
drop policy if exists "avatar : modifier le sien"  on storage.objects;
drop policy if exists "avatar : supprimer le sien" on storage.objects;
create policy "avatar : envoyer le sien" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar : modifier le sien" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar : supprimer le sien" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
