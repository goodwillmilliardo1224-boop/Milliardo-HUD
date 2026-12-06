# Milliardo Portfolio

Portfolio interactif et immersif inspiré des terminaux Linux et des interfaces HUD.

## 🚀 Technologies
- **Backend:** Flask (Python)
- **IA:** Groq API (Llama 3.3)
- **Frontend:** HTML5, CSS3, JavaScript

## 🛠️ Installation

1. Cloner le dépôt :
   ```bash
   git clone https://github.com/votre-user/milliardo.git
   cd milliardo
   ```

2. Créer un environnement virtuel :
   ```bash
   python -m venv venv
   source venv/bin/activate  # Linux/macOS
   # ou
   .\venv\Scripts\activate  # Windows
   ```

3. Installer les dépendances :
   ```bash
   pip install -r requirements.txt
   ```

4. Configurer la clé API Groq :
   ```bash
   export GROQ_API_KEY="votre_cle_ici"  # Linux/macOS
   # ou
   $env:GROQ_API_KEY="votre_cle_ici"  # PowerShell
   ```

5. Lancer l'application :
   ```bash
   python app.py
   ```

## 📂 Structure du projet
- `app.py` : Point d'entrée de l'application Flask.
- `projets.json` : Données des projets.
- `static/` : Fichiers statiques (CSS, JS, Images).
- `templates/` : Templates HTML.

## 🛡️ Sécurité
Projet réalisé dans le cadre d'un cursus en Cybersécurité. Focus sur la gestion sécurisée des clés API et la validation des entrées.


## Administration et Supabase

- Définir `SUPABASE_URL`, et côté serveur uniquement une clé **renouvelée** `SUPABASE_SECRET_KEY` (le nom historique `SUPABASE_KEY` reste compatible). L’URL et la clé doivent provenir du même projet. Ne jamais mettre la clé dans Git, le navigateur ou le code client.
- Les routes admin utilisent la table existante `public.projects` et le champ texte `image_url`. Aucun changement de schéma n’est requis si ces champs existent déjà. Le tableau de bord distingue une table vide d’une lecture en échec.
- Dans Supabase Storage, créer un bucket public nommé `project-images` (ou définir `SUPABASE_PROJECT_IMAGES_BUCKET` côté serveur), réservé aux couvertures destinées à être publiques. Limiter les types à PNG, JPEG et GIF, avec une taille maximale de 3 Mio. Ne pas autoriser les écritures anonymes. La clé secrète serveur doit rester derrière les routes admin.
- Une nouvelle couverture est enregistrée dans Storage avec un nom unique; `image_url` conserve sa référence, pas le fichier. Les anciens noms de fichiers restent pris en charge si leurs fichiers existent encore. Si une ancienne couverture n’existe que sur un PC, la resélectionner dans le formulaire de modification, sans recréer la ligne. Les anciens objets Storage ne sont pas supprimés automatiquement lors d’une édition ou d’une suppression du projet : après vérification des références, les retirer manuellement si nécessaire.
- Valider d’abord sur un projet Supabase de test et les variables d’environnement **Preview** de Vercel : connexion au tableau de bord, création sans couverture, création avec une image, affichage sur la page publique Art ou Cyber et remplacement d’une image. Le formulaire vérifie l’image et la base séparément; ne pas élargir les permissions anonymes pour masquer une erreur.

### Mettre en place les tables manquantes

1. Dans le SQL Editor du bon projet Supabase, lire l’état existant avec [`supabase/preflight.sql`](supabase/preflight.sql).
2. Vérifier les résultats, puis utiliser [`supabase/bootstrap.sql`](supabase/bootstrap.sql) uniquement pour créer les tables absentes. Le script ne modifie aucune table déjà présente. Si une table existante diffère, préparer une migration ciblée après examen de ses colonnes, contraintes et données.
3. Pour les images, créer le bucket public `project-images` dans Storage, limité aux couvertures destinées au portfolio. Ne pas ajouter de politique d’écriture publique.
4. Aucun projet ni abonnement de notification fictif n’est nécessaire. Les lignes de `projects` se créent depuis l’admin; les abonnements se créent lorsque les visiteurs s’abonnent réellement. Ne pas copier de données de production en prévisualisation.

L’application Flask accède aux deux tables via sa clé serveur. Les visiteurs passent par Flask, et non directement par l’API Supabase. Une table existante qui avait des accès publics nécessite un audit séparé; le script ne modifie pas ses permissions.
