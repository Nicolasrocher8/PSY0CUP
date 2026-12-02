# Psy0 Cup ✈

Mini-compétition Psy0 entre candidats Cadets Air France. Chacun crée son compte, poste son meilleur score Pilotest par exo avec une capture d'écran, et un arbitre IA (Claude) vérifie la capture avant d'enregistrer le score. Le classement se met à jour en direct.

- **Site** : HTML/CSS/JS statique, hébergé gratuitement sur GitHub Pages.
- **Comptes, base de données, temps réel, stockage des captures** : Supabase (gratuit).
- **Arbitre IA** : une fonction Supabase (`validate`) qui appelle l'API Claude avec **ta** clé Anthropic. La clé reste sur le serveur, jamais dans le site.

```
index.html                         la page (compète, connexion, inscription, mon compte)
config.js                          l'URL et la clé publique Supabase (à remplir)
assets/style.css, assets/app.js    le style néon / verre liquide et la logique
supabase/schema.sql                tables, sécurité, temps réel, bucket des captures
supabase/functions/validate/       l'arbitre IA (côté serveur)
```

---

## Mise en ligne (environ 30 min)

### 1. Créer le projet Supabase
1. Va sur https://supabase.com, crée un compte, puis **New project** (région : Paris / `eu-west-3`). Note le mot de passe de la base quelque part.
2. Une fois le projet prêt : **SQL Editor → New query**, colle tout le contenu de `supabase/schema.sql`, clique **Run**. Ça crée les tables, les règles de sécurité, les 14 exos, les dates (mer. 2 déc. 18h → dim. 13 déc. 12h) et le bucket `proofs`.
3. **Authentication → Sign In / Providers → Email** :
   - Pour que tes potes jouent tout de suite, désactive **Confirm email**. Si tu le laisses activé, chacun devra cliquer un lien reçu par e-mail avant de se connecter, et le service d'e-mail gratuit de Supabase est limité à quelques envois par heure.
4. **Authentication → URL Configuration** : mets dans **Site URL** l'adresse GitHub Pages (étape 4), par ex. `https://ton-pseudo.github.io/psy0-cup/`. Ajoute-la aussi dans **Redirect URLs**. Ça sert pour les liens « mot de passe oublié ».

### 2. Créer la clé Claude
1. Va sur https://console.anthropic.com → **API Keys → Create Key**. Ajoute quelques euros de crédit (**Billing**).
2. Coût : la fonction utilise Claude Opus 5.5, autour de 1 à 2 centimes par capture analysée. 5 € couvrent largement le weekend. La fonction limite aussi chaque joueur à 12 envois par 10 minutes.

### 3. Déployer l'arbitre IA
**Option simple, sans rien installer** : dans Supabase, **Edge Functions → Deploy a new function → Via Editor**, nomme-la exactement `validate`, colle le contenu de `supabase/functions/validate/index.ts`, puis **Deploy**.

**Option CLI** :
```bash
npm install -g supabase
supabase login
supabase link --project-ref TON_PROJECT_REF
supabase functions deploy validate
```

Ensuite, ajoute la clé : **Edge Functions → Secrets → Add new secret**, nom `ANTHROPIC_API_KEY`, valeur = ta clé `sk-ant-...`. Les autres variables (`SUPABASE_URL`, etc.) sont déjà fournies par Supabase.

Laisse l'option **Verify JWT** activée : seuls les joueurs connectés peuvent appeler la fonction.

### 4. Mettre le site sur GitHub Pages
1. Dans Supabase, **Project Settings → API** : copie **Project URL** et la clé **anon public**, et colle-les dans `config.js`. La clé anon est faite pour être publique. Ne mets jamais la clé `service_role` ni ta clé Anthropic dans le site.
2. Crée un dépôt GitHub (par ex. `psy0-cup`) et pousse ce dossier :
   ```bash
   git init
   git add .
   git commit -m "Psy0 Cup"
   git branch -M main
   git remote add origin https://github.com/TON-PSEUDO/psy0-cup.git
   git push -u origin main
   ```
3. Sur GitHub : **Settings → Pages → Source : Deploy from a branch → `main` / `(root)` → Save**. Le site est en ligne au bout d'une minute à l'adresse `https://ton-pseudo.github.io/psy0-cup/`.
4. Retourne à l'étape 1.4 pour coller cette adresse dans Supabase si ce n'est pas déjà fait.

### 5. Tester avant 18h
- Crée ton compte sur le site, vérifie que tu apparais au classement.
- Pour tester un envoi avant l'ouverture, avance temporairement la date d'ouverture : **Table Editor → competition**, modifie `open_at`, puis remets `2026-12-02 18:00:00+01` après ton test. Supprime ton score test dans **Table Editor → results**.

---

## Pendant la compète (rôle d'organisateur)
- **Les exos** : ce sont les 14 tests que Pilotest liste pour le psy0 cadets Air France (relevé du 2 décembre 2026). Chaque carte affiche sa catégorie, un conseil, le pourcentage qu'il fallait pour la classe 7 et un lien direct vers le test. Le score à envoyer est le **pourcentage** de fin de test, pas la classe Stanine. Pour modifier un conseil ou un exo : Table Editor → `exercises`.
- **Photos de profil** : chacun en ajoute une depuis « Mon compte ». Elles sont rognées en carré, réduites et stockées dans le bucket `avatars`.
- **Changer les dates** : Table Editor → `competition`.
- **Retirer un score douteux** : Table Editor → `results`, supprime la ligne (le joueur peut renvoyer).
- **Voir tous les envois, refusés compris, avec la raison** : Table Editor → `attempts`.
- **Logs de l'arbitre IA** : Edge Functions → `validate` → Logs.

## Comment l'IA valide
Le site réduit la capture (JPEG, 1600 px max) et l'envoie à la fonction `validate`, qui :
1. vérifie que le joueur est connecté et que la compète est ouverte ;
2. refuse une capture déjà validée pour un autre joueur (empreinte SHA-256) ;
3. demande à Claude si l'image est bien un écran de résultat du bon exo, quel score il lit, et s'il voit des traces de retouche ;
4. n'accepte que si l'image est jugée valide, que le score lu correspond au score déclaré (à 0,5 % près) et que la confiance est d'au moins 0,6 ;
5. n'enregistre le score que s'il bat le record du joueur, et garde la capture comme preuve visible par tous.

Tout se passe côté serveur : un joueur ne peut pas écrire un score directement dans la base, les règles de sécurité l'en empêchent.
