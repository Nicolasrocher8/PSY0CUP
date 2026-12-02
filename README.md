# Psy0 Cup ✈

Mini-compétition Psy0 entre candidats Cadets Air France. Chacun crée son compte, envoie son meilleur score Pilotest par exo avec une capture d'écran, et l'organisateur valide chaque capture avant que le score entre au classement. Le classement se met à jour en direct.

**Site en ligne : https://nicolasrocher8.github.io/PSY0CUP/**

- **Site** : HTML/CSS/JS statique, hébergé sur GitHub Pages (dépôt `Nicolasrocher8/PSY0CUP`, branche `main`, racine).
- **Comptes, base, temps réel, captures, photos de profil** : Supabase (projet `mebanyxbsultujqlgktj`).

```
index.html                  la page (compète, connexion, inscription, mon compte, orga)
config.js                   l'URL et la clé publique Supabase
assets/style.css, app.js    le style néon / verre liquide et la logique
assets/logo.svg             le logo (horizon artificiel)
supabase/schema.sql         tables, règles de sécurité, droits, fonctions de validation, buckets
supabase/config.toml        réglages d'inscription (adresse du site, pas d'e-mail de confirmation)
```

## Comment ça marche
1. Un joueur envoie un exo : son pourcentage Pilotest et la capture de l'écran de fin de test. La capture est stockée et l'envoi part **en attente**. Un seul envoi en attente par exo : un nouvel envoi remplace le précédent.
2. L'organisateur ouvre l'onglet **Orga** : chaque envoi y apparaît avec la capture, le score déclaré et le record actuel du joueur. Une alerte s'affiche si la même image a déjà été envoyée par un autre joueur.
3. **Valider** : le score entre au classement s'il bat le record du joueur. **Refuser** : on peut choisir une raison, que le joueur voit dans son historique.
4. Classement : sur chaque exo, le meilleur score du groupe vaut 100 points, les autres marquent au prorata. Le total fait le classement.

Les joueurs ne peuvent rien écrire directement au classement : seules les fonctions réservées à l'organisateur le font (`review_submission`, `remove_result`). Les envois ne sont acceptés qu'entre l'ouverture et la clôture.

## Devenir organisateur
Crée ton compte sur le site, va dans **Mon compte** et clique **Devenir organisateur**. Le bouton n'apparaît que tant que personne ne l'est : fais-le **avant** de partager le lien. L'onglet **Orga** apparaît alors en haut, avec le nombre d'envois à valider.

## Réglages pendant la compète (dans Supabase → Table Editor)
- **Dates** : table `competition` (ouverture mer. 2 déc. 18h, clôture dim. 13 déc. 12h).
- **Exos et conseils** : table `exercises`. Ce sont les 14 tests que Pilotest liste pour le psy0 cadets Air France (relevé du 2 décembre 2026). Le score est le **pourcentage** de fin de test, pas la classe Stanine.
- **Ajouter un autre organisateur** : table `admins`, ajoute l'id de son profil (table `profiles`).
- **Retirer un score** : depuis le site (clique un score au classement → « Retirer ce score »), ou table `results`.

## Remettre en place depuis zéro
1. Crée un projet Supabase et lance `supabase/schema.sql` dans **SQL Editor**.
2. Dans **Authentication**, désactive « Confirm email » et mets l'adresse du site en *Site URL* (ou `supabase config push`).
3. Copie la *Project URL* et la clé *anon public* (**Project Settings → API**) dans `config.js`. Ne mets jamais la clé `service_role` dans le site.
4. Pousse le dossier sur GitHub et active **Settings → Pages → `main` / `(root)`**.
