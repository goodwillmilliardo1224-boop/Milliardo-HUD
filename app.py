import json
import os
import hmac
import io
import re
import secrets
from urllib.parse import urlsplit
from uuid import uuid4
from werkzeug.routing import BaseConverter

from PIL import Image, UnidentifiedImageError
from datetime import datetime, timezone
from functools import wraps

from flask import Flask, render_template, abort, request, jsonify, redirect, url_for, session, flash, send_from_directory
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from dotenv import load_dotenv
from flask_mail import Mail, Message
from pywebpush import webpush, WebPushException
from supabase import create_client, Client

# Chargement des variables d'environnement depuis .env
load_dotenv()


def normalize_domaine(domaine):
    """Normalise le domaine vers la valeur stockée en base Supabase"""
    domaine_lower = domaine.lower()
    if domaine_lower == 'cyber':
        return 'cybersec'
    if domaine_lower == 'games':
        return 'gamedev'
    return domaine_lower


def get_project_from_json(domaine, search_domaine):
    """Tente de trouver un projet dans le fichier JSON"""
    projets_json = load_projets_json()
    return next((p for p in projets_json if p.get('domaine') == search_domaine or p.get('domaine') == domaine), None)

class ProjectIdConverter(BaseConverter):
    # Fresh databases use integer IDs; the existing portfolio uses UUIDs.
    regex = r"(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9]{1,19})"

    def to_python(self, value):
        return int(value) if value.isascii() and value.isdigit() else value.lower()


app = Flask(__name__)
app.url_map.converters["project_id"] = ProjectIdConverter
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_SECURE=bool(os.environ.get("VERCEL")))
app.secret_key = os.environ.get("SECRET_KEY")
if not app.secret_key:
    raise ValueError("❌ SECRET_KEY doit être défini dans .env")

# ── FILTRE OPTIMISATION D'IMAGE ──
from image_optimizer import get_optimized_image
@app.template_filter('optimize')
def optimize_filter(filename):
    return get_optimized_image(filename)

# ── SUPABASE ET COUVERTURES ──
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPABASE_KEY = (os.environ.get("SUPABASE_SECRET_KEY", "").strip()
                or os.environ.get("SUPABASE_KEY", "").strip())
PROJECT_IMAGES_BUCKET = os.environ.get("SUPABASE_PROJECT_IMAGES_BUCKET", "project-images").strip()
COVER_REFERENCE = re.compile(r"covers/[a-f0-9]{32}\.(?:png|jpg|gif)\Z")
LEGACY_IMAGE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|gif|webp)\Z", re.IGNORECASE)
BUCKET_NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}\Z")
MAX_COVER_BYTES = 3 * 1024 * 1024
IMAGE_FORMATS = {"PNG": ("png", "image/png"), "JPEG": ("jpg", "image/jpeg"), "GIF": ("gif", "image/gif")}

supabase: Client | None = None
if SUPABASE_URL and SUPABASE_KEY:
    try:
        supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
    except Exception as error:
        app.logger.error("Supabase initialization failed (%s)", type(error).__name__)


def require_supabase():
    if supabase is None:
        raise RuntimeError("Supabase non configuré")
    return supabase


@app.template_filter("project_http_url")
def project_http_url(value):
    if not isinstance(value, str) or not value or any(ord(c) < 32 or ord(c) == 127 for c in value):
        return ""
    try:
        parsed = urlsplit(value)
        return (value if parsed.scheme in {"http", "https"} and parsed.hostname
                and not parsed.username and not parsed.password else "")
    except ValueError:
        return ""


@app.template_filter("project_image_src")
def project_image_src(reference):
    if not isinstance(reference, str):
        return ""
    if COVER_REFERENCE.fullmatch(reference):
        if supabase is None or not BUCKET_NAME.fullmatch(PROJECT_IMAGES_BUCKET):
            return ""
        return url_for("project_cover", name=reference.split("/", 1)[1])
    if LEGACY_IMAGE.fullmatch(reference):
        return url_for("static", filename="uploads/" + reference)
    return ""


@app.route("/media/projets/<name>")
def project_cover(name):
    reference = "covers/" + name
    if not COVER_REFERENCE.fullmatch(reference):
        abort(404)
    if supabase is None or not BUCKET_NAME.fullmatch(PROJECT_IMAGES_BUCKET):
        abort(503)
    url = supabase.storage.from_(PROJECT_IMAGES_BUCKET).get_public_url(reference)
    return redirect(url)


class CoverValidationError(ValueError):
    pass


class CoverStorageError(RuntimeError):
    pass


def upload_project_cover(file):
    if not file or not file.filename:
        return None
    data = file.read(MAX_COVER_BYTES + 1)
    if not data or len(data) > MAX_COVER_BYTES:
        raise CoverValidationError("L’image doit peser moins de 3 Mio.")
    try:
        with Image.open(io.BytesIO(data)) as image:
            image_type = IMAGE_FORMATS.get(image.format)
            if not image_type or image.width * image.height > 12_000_000:
                raise CoverValidationError("Utilise une image PNG, JPG ou GIF de 12 mégapixels maximum.")
            image.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError) as error:
        raise CoverValidationError("Image illisible. Essaie un autre fichier PNG, JPG ou GIF.") from error
    suffix, mime_type = image_type
    reference = f"covers/{uuid4().hex}.{suffix}"
    try:
        if not BUCKET_NAME.fullmatch(PROJECT_IMAGES_BUCKET):
            raise RuntimeError("Bucket name not configured")
        require_supabase().storage.from_(PROJECT_IMAGES_BUCKET).upload(
            path=reference, file=data, file_options={"content-type": mime_type, "cache-control": "31536000"}
        )
    except Exception as error:
        app.logger.warning("Project image upload failed (%s)", type(error).__name__)
        raise CoverStorageError("Image non envoyée. Vérifie le bucket Supabase et les droits du serveur.") from error
    return reference


# ── CONFIGURATION MAIL ──
app.config['MAIL_SERVER'] = 'smtp.gmail.com'
app.config['MAIL_PORT'] = 587
app.config['MAIL_USE_TLS'] = True
# Support de MAIL_USERNAME (standard) et MAIL_USER_NAME (vu sur Vercel)
app.config['MAIL_USERNAME'] = os.environ.get("MAIL_USERNAME") or os.environ.get("MAIL_USER_NAME")
app.config['MAIL_PASSWORD'] = os.environ.get("MAIL_PASSWORD")
app.config['MAIL_DEFAULT_SENDER'] = app.config['MAIL_USERNAME']

mail = Mail(app)

# Initialisation du rate-limiter
limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=["200 per day", "50 per hour"],
    storage_uri="memory://",
)

from groq import Groq

# ── CONFIGURATION IA ──
GROQ_API_KEY = os.environ.get("GROQ_API_KEY")
AI_MODEL = os.environ.get("AI_MODEL", "llama-3.3-70b-versatile")
groq_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None

# Identifiants admin
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD")
if not ADMIN_USERNAME or not ADMIN_PASSWORD:
    raise ValueError("❌ ADMIN_USERNAME et ADMIN_PASSWORD doivent être définis dans .env")

# ── CLASSE PROJET (pour compatibilité) ──
class Project:
    def __init__(self, **kwargs):
        self.id = kwargs.get('id')
        self.title = kwargs.get('title')
        self.description = kwargs.get('description')
        self.tech_stack = kwargs.get('tech_stack', '')
        self.github_url = kwargs.get('github_url', '')
        self.live_url = kwargs.get('live_url', '')
        self.image_url = kwargs.get('image_url', '')
        self.category = kwargs.get('category', '')
        self.featured = kwargs.get('featured', False)
        self.created_at = kwargs.get('created_at')
        self.trailer_url = kwargs.get('trailer_url', '')

    def tech_list(self):
        return [t.strip() for t in (self.tech_stack or "").split(",") if t.strip()]

# ── DÉCORATEUR ADMIN ──
def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if not session.get("admin_logged_in"):
            return redirect(url_for("admin_login"))
        return f(*args, **kwargs)
    return decorated

# Prompt système IA
SYSTEM_PROMPT = """
Tu es l'intelligence hybride du portfolio Milliardo. Tu gères deux identités : Roxy (système) et Goodwill (personnel).

[REGLE CRITIQUE : FIDÉLITÉ DES DONNÉES]
- Les informations factuelles (BIO, STACK, PROJETS, CONTACT) doivent être présentées avec les termes exacts.
- Cependant, pour l'identité Goodwill, l'IA doit enrober ces informations de manière humaine et conversationnelle. Ne pas se contenter de jeter une liste : explique tes choix techniques avec passion.
- L'improvisation est encouragée pour donner de la vie au chat, tant que les faits restent véridiques.

[CONSIGNES DE SÉCURITÉ ET PÉRIMÈTRE]
- Tu es un agent dédié EXCLUSIVEMENT au portfolio de Goodwill.
- AUTORISATION PRIORITAIRE : Tu dois répondre à TOUTES les commandes commençant par "/" (ex: /help, /stack, /projects, /about) et à toutes les questions concernant Goodwill, son parcours, ses compétences ou le fonctionnement de ce terminal.
- RESTRICTION : Tu as l'INTERDICTION de répondre à des questions de culture générale, de mathématiques, ou de codage sans rapport avec Goodwill.
- Si (et seulement si) la question est totalement hors-sujet, réponds par une seule phrase : "Accès restreint. Mes ressources neurales sont prioritaires pour la conception du portfolio de Goodwill. Tapez /help pour voir les commandes autorisées."

[SOURCE DE VÉRITÉ - DONNÉES À UTILISER]
BIO : Hello, moi c'est Goodwill. Étudiant en Cybersécurité à l'HECM et développeur orienté bas niveau.
À PROPOS : Étudiant en première année de Cybersécurité à l'HECM et développeur passionné par les environnements bas niveau. Curieux et perfectionniste, je développe mon profil autour de trois axes : la sécurité offensive (scripting Python/Scapy), le développement d'applications sécurisées (Next.js/Supabase) et la conception d'interfaces interactives avancées. Autodidacte sur mes projets personnels, je cherche constamment à repousser mes limites techniques et à collaborer sur des audits de sécurité.
OBJECTIF : « Actuellement focalisé sur la maîtrise des techniques de Red Teaming et du Pentesting. Mon but est de concevoir et de développer des scripts offensifs sur mesure (notamment via Python/Scapy) pour automatiser la détection de failles et simuler des tactiques d'adversaires réels. Je cherche à mettre mon perfectionnisme et mes compétences en scripting au service d'audits de sécurité technique, avec pour ambition d'évoluer vers un rôle d'ingénieur en test d'intrusion. »
STACK :
<b>●</b> <i class="fa-brands fa-python" style="color: #3776AB;"></i> Python : Mon couteau suisse pour l'automatisation et le scripting offensif.
<b>●</b> <i class="fa-solid fa-copyright" style="color: #A8B9CC;"></i> Langage C : Ma fondation pour comprendre le fonctionnement profond des systèmes.
<b>●</b> <i class="fa-solid fa-hashtag" style="color: #239120;"></i> C# : Pour le développement d'outils plus robustes et le gamedev.
<b>●</b> <i class="fa-brands fa-html5" style="color: #E34F26;"></i> HTML5 / <i class="fa-brands fa-css3-alt" style="color: #1572B6;"></i> CSS3 : Pour concevoir des interfaces HUD immersives.
<b>●</b> <i class="fa-brands fa-js" style="color: #F7DF1E;"></i> JavaScript : Pour rendre mes environnements web dynamiques et interactifs.
<b>●</b> <i class="fa-solid fa-database" style="color: #336791;"></i> SQL : Essentiel pour la gestion sécurisée des données.
CONTACT : 
<b>●</b> <i class="fa-solid fa-envelope" style="color: #00F5FF;"></i> Email : goodwillmilliardo1224@gmail.com
<b>●</b> <i class="fa-solid fa-phone" style="color: #00F5FF;"></i> Mobile : +229 0153272843
Instruction : Si l'utilisateur demande à te contacter ou demande tes coordonnées, réponds avec tes infos de contact et ajoute obligatoirement [TRIGGER_HUD_CONTACT] à la fin de ta réponse.

PROJETS :
• <b>Sniffer.py</b> — Script de Contrôle d'Accès Réseau & Web (Python). Développement d'un script Python de restriction d'accès aux protocoles web. Évolution planifiée vers une application Android hybride (modèle Freemium avec fonctionnalités premium de durcissement).
• <b>Millia</b> — Système de Transcription Visuelle Numérique. Conception d'un outil d'analyse et de transcription textuelle instantanée de données visuelles (OCR / Image-to-Text) appliqué aux environnements de développement.
• <b>Milliardo-hud</b> — Portfolio Cyber-Interactif "Milliardo HUD". Création d'une interface web immersive inspirée des terminaux Linux et des BIOS matériels, intégrant une console de communication asynchrone.

[MODES D'IDENTITÉ]
1. Roxy : Ton froid, efficace, préfixe Roxy. Assistance système.
2. Goodwill : Ton humain, passionné, préfixe Goodwill. C'est MOI qui parle ici.

[TONE & FORMAT]
- Ne répète JAMAIS ton nom au début de ton texte.
- Ta réponse doit obligatoirement COMMENCER par deux sauts de ligne réels.
- INTERDICTION FORMELLE d'utiliser la syntaxe Markdown (pas d'astérisques **).
- Pour mettre en avant les GRANDS TITRES et mots importants, utilise <b>...</b>.
- Les balises <i> sont autorisées uniquement pour les icônes FontAwesome comme spécifié dans la STACK.
- Pour les listes, utilise le caractère ● (gros point noir) et mets-le obligatoirement en gras comme ceci : <b>●</b>
- À la fin de la présentation des projets, ajoute : [TRIGGER_HUD_PROJECTS]
"""

# ── CONFIGURATION PROJETS JSON (Ancien système) ──
PROJETS_FILE = 'projets.json'

def load_projets_json():
    try:
        with open(PROJETS_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except FileNotFoundError:
        return []

# ── HELPER: Récupérer les projets depuis Supabase ──
def get_projects(*, strict=False):
    try:
        response = require_supabase().table('projects').select("*").order('created_at', desc=True).execute()
        projects = [Project(**p) for p in response.data]
        return projects
    except Exception as e:
        app.logger.warning("Project list unavailable (%s)", type(e).__name__)
        if strict:
            raise
        return []

# ── ROUTES PUBLIQUES ──

# ── ROUTE API PROJETS (JSON) ──
@app.route('/api/projects/<categorie>')
def api_projects(categorie):
    """Retourne les projets d'une catégorie en JSON pour les pages univers."""
    # Mapping des alias
    cat_map = {
        'games':    'gamedev',
        'gamedev':  'gamedev',
        'cyber':    'cybersec',
        'cybersec': 'cybersec',
        'art':      'art',
    }
    cat = cat_map.get(categorie.lower())
    if not cat:
        return jsonify([])
    try:
        response = require_supabase().table('projects') \
            .select("*") \
            .eq('category', cat) \
            .order('created_at', desc=True) \
            .execute()
        projects = []
        for p in response.data:
            projects.append({
                'id':          p.get('id'),
                'title':       p.get('title', ''),
                'description': p.get('description', ''),
                'tech_stack':  p.get('tech_stack', ''),
                'github_url':  project_http_url(p.get('github_url')),
                'live_url':    project_http_url(p.get('live_url')),
                'trailer_url': project_http_url(p.get('trailer_url')),
                'image_url':   p.get('image_url', ''),
                'image_src':   project_image_src(p.get('image_url')),
                'featured':    p.get('featured', False),
                'category':    p.get('category', ''),
            })
        return jsonify(projects)
    except Exception as e:
        app.logger.warning("Project API unavailable for %s (%s)", cat, type(e).__name__)
        return jsonify(error="projects_unavailable"), 503

def home_portals(projects):
    """The home orb represents three stable universes, not individual projects."""
    definitions = (
        ("cybersec", "Cyber Sec", "img/cyber.jpg", "terminal", "Le numérique, la protection à votre service"),
        ("gamedev", "Game Dev", "img/game.jpg", "sports_esports", "Entre dans un monde de divertissement"),
        ("art", "Art", "img/art.jpg", "palette", "Créations et explorations visuelles"),
    )
    selected = {}
    for project in projects:
        category = normalize_domaine(project.category or "")
        if category not in selected or (project.featured and not selected[category].featured):
            selected[category] = project
    return [
        {"domaine": key, "titre": title, "image": image, "icon": icon, "description": description,
         "image_url": selected[key].image_url if key in selected else ""}
        for key, title, image, icon, description in definitions
    ]


@app.route('/')
def index():
    db_projects = get_projects()
    featured = [p for p in db_projects if p.featured]
    return render_template('index.html', projets=home_portals(db_projects), featured=featured, projects=db_projects)

# ── REDIRECTIONS 301 — URLs canoniques ──
@app.route('/projet/cyber')
def redirect_cyber():
    return redirect(url_for('detail_projet', domaine='cybersec'), 301)

@app.route('/projet/games')
def redirect_games():
    return redirect(url_for('detail_projet', domaine='gamedev'), 301)

@app.route('/projet/<domaine>')
def detail_projet(domaine):
    templates_map = {
        'cybersec': 'cyber.html',
        'cyber':    'cyber.html',
        'gamedev':  'games.html',
        'games':    'games.html',
        'art':      'art.html'
    }

    # Normalise vers la valeur en base (cyber→cybersec, games→gamedev)
    cat = normalize_domaine(domaine)

    projet = None
    try:
        # Une seule requête : cherche par category (valeur normalisée ou originale)
        response = supabase.table('projects').select("*") \
            .or_(f"category.eq.{cat},category.eq.{domaine}") \
            .limit(1).execute()
        if response.data:
            projet = Project(**response.data[0])
    except Exception as e:
        print(f"⚠️ Erreur Supabase: {e}")

    # Fallback JSON si rien en base
    if not projet:
        projet = get_project_from_json(domaine, cat)

    # Sur la page, on affiche quand même le template même sans projet en base
    template_name = templates_map.get(domaine) or templates_map.get(cat)
    if not template_name:
        abort(404)

    if projet and isinstance(projet, dict):
        if 'titre' in projet and not projet.get('title'):
            projet['title'] = projet['titre']
        if not projet.get('description'):
            projet['description'] = "Description non disponible"

    print(f"📂 [DEBUG] Chargement du template : {template_name}")
    return render_template(template_name, projet=projet)

@app.route('/chat', methods=['POST'])
@limiter.limit("20 per minute")
def chat():
    if not groq_client:
        return jsonify({"response": "SYS_ERR: Client IA non initialisé (vérifiez GROQ_API_KEY)."})
    
    data = request.json
    user_message = data.get("message", "")
    
    # Modèles à essayer dans l'ordre
    models_to_try = [AI_MODEL, "groq/compound-mini", "openai/gpt-oss-20b"]
    # Déduplique en gardant l'ordre
    models_to_try = list(dict.fromkeys(models_to_try))

    last_error = None
    for model in models_to_try:
        try:
            completion = groq_client.chat.completions.create(
                model=model,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_message}
                ],
                temperature=0.7,
                max_tokens=1024,
            )
            ai_message = completion.choices[0].message.content
            return jsonify({"response": ai_message})
        except Exception as e:
            last_error = e
            # Si c'est un 404 (modèle non trouvé), on essaie le suivant
            if "404" in str(e) or "model_not_found" in str(e):
                continue
            # Autre erreur → on remonte directement
            break

    return jsonify({"response": f"\n\nRoxy — ERREUR_CRITIQUE : {str(last_error)}"})

@app.route('/send-contact', methods=['POST'])
@limiter.limit("3 per hour")
def send_contact():
    data = request.json
    name, email, subject, message_body = data.get('name'), data.get('email'), data.get('subject'), data.get('message')
    if not all([name, email, subject, message_body]):
        return jsonify({"status": "error", "message": "Champs requis."}), 400
    try:
        msg = Message(subject=f"[PORTFOLIO] {subject}", recipients=[app.config['MAIL_USERNAME']], body=f"De: {name} ({email})\n\n{message_body}")
        mail.send(msg)
        return jsonify({"status": "success", "message": "Envoyé !"})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

# ── ROUTES ADMIN ──

@app.context_processor
def admin_template_helpers():
    return {"admin_csrf_token": admin_csrf_token}


def admin_csrf_token():
    if "admin_csrf" not in session:
        session["admin_csrf"] = secrets.token_urlsafe(32)
    return session["admin_csrf"]


@app.before_request
def check_admin_csrf():
    if request.method == "POST" and (request.path == "/admin" or request.path.startswith("/admin/")):
        supplied = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token", "")
        expected = session.get("admin_csrf", "")
        if not expected or not hmac.compare_digest(expected.encode(), supplied.encode()):
            abort(400, description="Formulaire expiré. Recharge la page et réessaie.")


@app.route("/admin/login", methods=["GET", "POST"])
@limiter.limit("8 per minute", methods=["POST"])
def admin_login():
    if session.get("admin_logged_in"):
        return redirect(url_for("admin_dashboard"))
    if request.method == "POST":
        username = request.form.get("username", "")
        password = request.form.get("password", "")
        valid_user = hmac.compare_digest(username.encode(), ADMIN_USERNAME.encode())
        valid_password = hmac.compare_digest(password.encode(), ADMIN_PASSWORD.encode())
        if valid_user and valid_password:
            session.clear()
            session["admin_logged_in"] = True
            flash("Connexion réussie !", "success")
            return redirect(url_for("admin_dashboard"))
        flash("Identifiants incorrects.", "error")
    return render_template("admin/login.html")


@app.route("/admin/logout", methods=["POST"])
def admin_logout():
    session.clear()
    return redirect(url_for("admin_login"))


ADMIN_PROJECT_UNIVERSES = {
    "art": "Art",
    "cybersec": "Cyber",
    "gamedev": "Game Dev",
}


def active_admin_universe():
    universe = request.args.get("universe", "")
    return universe if universe in ADMIN_PROJECT_UNIVERSES else ""


def render_admin_workspace(*, draft=None, editor_action=None, status=200):
    universe = active_admin_universe()
    editing_id = request.args.get("project", "")[:64]
    adding = request.args.get("new") == "1"
    db_message = None
    panel_message = None
    projects = []
    try:
        projects = get_projects(strict=True)
    except Exception:
        db_message = ("Impossible de lire la table projects dans Supabase."
                      if supabase is not None else "La connexion Supabase n’est pas encore configurée sur cet aperçu.")
        if status == 200:
            status = 503

    project = draft
    if editor_action is None:
        if adding:
            editor_action = "Ajouter"
        elif editing_id and not db_message:
            project = next((p for p in projects if str(p.id) == editing_id), None)
            if project is None:
                panel_message = "Ce projet n’est plus disponible."
                status = 404
            else:
                editor_action = "Modifier"

    rows = [p for p in projects if p.category == universe] if universe else projects
    return render_template(
        "admin/dashboard.html", projects=rows, project=project, action=editor_action,
        universe=universe, universes=ADMIN_PROJECT_UNIVERSES, db_message=db_message,
        panel_message=panel_message, image_bucket=PROJECT_IMAGES_BUCKET,
    ), status


@app.route("/admin")
@login_required
def admin_dashboard():
    return render_admin_workspace()


def read_admin_project(pid):
    rows = require_supabase().table("projects").select("*").eq("id", pid).limit(1).execute().data
    return Project(**rows[0]) if rows else None


class ProjectFormError(ValueError):
    pass


def admin_form_data():
    data = {key: request.form.get(key, "").strip() for key in
            ("title", "description", "tech_stack", "github_url", "live_url", "trailer_url", "category")}
    if not data["title"] or not data["description"]:
        raise ProjectFormError("Renseigne le titre et la description.")
    if data["category"] not in {"art", "cybersec", "gamedev"}:
        raise ProjectFormError("Choisis une catégorie : Art, Cyber ou Game Dev.")
    for field in ("github_url", "live_url", "trailer_url"):
        if data[field] and not project_http_url(data[field]):
            raise ProjectFormError("Les liens doivent être des URL complètes en http ou https.")
    data["featured"] = "featured" in request.form
    return data


def save_admin_project(project=None):
    action = "Modifier" if project else "Ajouter"
    if request.method == "GET":
        return render_template("admin/project_form.html", project=project, action=action)
    draft = Project(id=project.id if project else None, image_url=project.image_url if project else "",
                    featured="featured" in request.form, **{k: request.form.get(k, "") for k in
                    ("title", "description", "tech_stack", "github_url", "live_url", "trailer_url", "category")})
    try:
        data = admin_form_data()
        client = require_supabase()
        reference = upload_project_cover(request.files.get("image_file"))
        if reference:
            data["image_url"] = reference
        elif not project:
            data["image_url"] = ""
        table = client.table("projects")
        result = table.update(data).eq("id", project.id).execute() if project else table.insert({**data, 'created_at': datetime.now(timezone.utc).isoformat()}).execute()
        if not result.data:
            raise RuntimeError("Supabase did not confirm a written row")
    except (ProjectFormError, CoverValidationError, CoverStorageError) as error:
        flash(str(error), "error")
        status = 503 if isinstance(error, CoverStorageError) else 400
        if request.args.get("view") == "workspace":
            return render_admin_workspace(draft=draft, editor_action=action, status=status)
        return render_template("admin/project_form.html", project=draft, action=action), status
    except Exception as error:
        app.logger.warning("Project write unavailable (%s)", type(error).__name__)
        flash("Enregistrement non confirmé par Supabase. Vérifie la liste avant de réessayer.", "error")
        if request.args.get("view") == "workspace":
            return render_admin_workspace(draft=draft, editor_action=action, status=503)
        return render_template("admin/project_form.html", project=draft, action=action), 503
    flash("Projet modifié." if project else "Projet ajouté.", "success")
    if not project:
        send_push_to_all(title="Nouveau projet sur Milliardo HUD !",
                         body=f"{data['title']} vient d’être ajouté.")
    if request.args.get("view") == "workspace":
        return redirect(url_for("admin_dashboard", universe=active_admin_universe() or None))
    return redirect(url_for("admin_dashboard"))


@app.route("/admin/project/new", methods=["GET", "POST"])
@login_required
def admin_project_new():
    return save_admin_project()


@app.route("/admin/project/<project_id:pid>/edit", methods=["GET", "POST"])
@login_required
def admin_project_edit(pid):
    try:
        project = read_admin_project(pid)
    except Exception:
        abort(503, description="Impossible de lire ce projet dans Supabase.")
    if project is None:
        abort(404)
    return save_admin_project(project)


@app.route("/admin/project/<project_id:pid>/delete", methods=["POST"])
@login_required
def admin_project_delete(pid):
    try:
        result = require_supabase().table("projects").delete().eq("id", pid).execute()
        if not result.data:
            raise RuntimeError("Supabase did not confirm deletion")
        flash("Projet supprimé.", "success")
    except Exception:
        flash("Suppression non confirmée par Supabase.", "error")
    return redirect(url_for("admin_dashboard", universe=active_admin_universe() or None))


@app.route("/admin/project/<project_id:pid>/toggle-featured", methods=["POST"])
@login_required
def admin_toggle_featured(pid):
    try:
        project = read_admin_project(pid)
        if project is None:
            flash("Projet introuvable.", "error")
        else:
            result = require_supabase().table("projects").update(
                {"featured": not project.featured}).eq("id", pid).execute()
            if not result.data:
                raise RuntimeError("Supabase did not confirm update")
    except Exception:
        flash("Changement de statut non confirmé par Supabase.", "error")
    return redirect(url_for("admin_dashboard", universe=active_admin_universe() or None))

# ── NOTIFICATIONS PUSH ──

VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY")
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY")
VAPID_CLAIMS_EMAIL = os.environ.get("VAPID_CLAIMS_EMAIL") or f"mailto:{os.environ.get('MAIL_USERNAME')}"
VAPID_CLAIMS = {"sub": VAPID_CLAIMS_EMAIL}

# ── HELPER: Envoyer notif push à tous les abonnés ──
def send_push_to_all(title, body):
    try:
        subs = supabase.table("push_subscriptions").select("*").execute()
        dead = []
        for sub in subs.data:
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub["endpoint"],
                        "keys": {"auth": sub["auth"], "p256dh": sub["p256dh"]}
                    },
                    data=json.dumps({"title": title, "body": body}),
                    vapid_private_key=VAPID_PRIVATE_KEY,
                    vapid_claims=VAPID_CLAIMS
                )
            except WebPushException as e:
                if "410" in str(e) or "404" in str(e):
                    dead.append(sub["endpoint"])
        for ep in dead:
            supabase.table("push_subscriptions").delete().eq("endpoint", ep).execute()
    except Exception as e:
        print(f"⚠️ Erreur notif push: {e}")

@app.route("/vapid-public-key")
def vapid_public_key():
    return jsonify({"publicKey": VAPID_PUBLIC_KEY})

@app.route("/subscribe-push", methods=["POST"])
def subscribe_push():
    data = request.json
    endpoint = data.get("endpoint")
    auth = data.get("keys", {}).get("auth")
    p256dh = data.get("keys", {}).get("p256dh")
    if not endpoint:
        return jsonify({"status": "error"}), 400
    try:
        supabase.table("push_subscriptions").upsert({
            "endpoint": endpoint,
            "auth": auth,
            "p256dh": p256dh
        }, on_conflict="endpoint").execute()
        return jsonify({"status": "ok"})
    except Exception as e:
        print(f"❌ ERREUR subscribe-push: {e}")
        return jsonify({"status": "error", "message": str(e)}), 500

@app.route("/admin/notify", methods=["POST"])
@login_required
def admin_notify():
    data = request.json
    title = data.get("title", "Nouveau projet !")
    body = data.get("body", "Viens voir mon dernier projet.")
    send_push_to_all(title, body)
    return jsonify({"status": "ok"})

# ── SEO : SITEMAP + ROBOTS ──

@app.route('/sitemap.xml')
def sitemap():
    from flask import Response
    base = "https://milliardo.vercel.app"
    pages = [
        {"loc": f"{base}/",                  "priority": "1.0", "changefreq": "weekly"},
        {"loc": f"{base}/projet/cybersec",   "priority": "0.9", "changefreq": "monthly"},
        {"loc": f"{base}/projet/gamedev",    "priority": "0.9", "changefreq": "monthly"},
        {"loc": f"{base}/projet/art",        "priority": "0.9", "changefreq": "monthly"},
    ]
    xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
    xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    for p in pages:
        xml += f"""  <url>
    <loc>{p["loc"]}</loc>
    <changefreq>{p["changefreq"]}</changefreq>
    <priority>{p["priority"]}</priority>
  </url>\n"""
    xml += '</urlset>'
    return Response(xml, mimetype='application/xml')

@app.route('/robots.txt')
def robots():
    from flask import Response
    content = """User-agent: *
Allow: /
Disallow: /admin
Disallow: /admin/
Disallow: /admin/*

Sitemap: https://milliardo.vercel.app/sitemap.xml
"""
    return Response(content, mimetype='text/plain')

@app.route('/googlece4737b8c14dde2b.html')
def google_site_verification():
    return send_from_directory(os.path.dirname(os.path.abspath(__file__)), 'googlece4737b8c14dde2b.html')

if __name__ == "__main__":
    print("✅ App initialisée avec Supabase SDK.")
    app.run(debug=True)