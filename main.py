import asyncio
import hashlib
import json
import os
import logging
from contextlib import asynccontextmanager
from datetime import date
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, StreamingResponse, Response, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from dotenv import load_dotenv
from database import engine, SessionLocal
from models import Base, SiteContent
from routers import enrollment
from routers import admin_content
from routers import auth
from storage import load_content
from whatsapp_queue import process_queue

load_dotenv()

logger = logging.getLogger("whatsapp_queue")


def _seed_from_json():
    """Seed any missing site_content sections from content.json."""
    json_path = os.path.join(os.path.dirname(__file__), "content.json")
    if not os.path.exists(json_path):
        return
    db = SessionLocal()
    try:
        with open(json_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        existing_keys = {row.key for row in db.query(SiteContent.key).all()}
        added = 0
        for key, value in data.items():
            if key not in existing_keys:
                db.add(SiteContent(key=key, value=value))
                added += 1
        if added > 0:
            db.commit()
            print(f"[startup] Seeded {added} missing content sections from content.json")
    finally:
        db.close()

def _seed_admin_user():
    """Seed the default AdminUser if none exists."""
    from models import AdminUser
    import bcrypt
    db = SessionLocal()
    try:
        if db.query(AdminUser).count() == 0:
            username = os.getenv("ADMIN_USER", "surobahare")
            password = os.getenv("ADMIN_PASSWORD", "surobahare@123")
            recovery_code = os.getenv("ADMIN_RECOVERY_CODE", "RECOVERY123")
            
            salt = bcrypt.gensalt()
            hashed = bcrypt.hashpw(password.encode('utf-8'), salt).decode('utf-8')
            
            admin = AdminUser(
                username=username,
                password_hash=hashed,
                recovery_code=recovery_code
            )
            db.add(admin)
            db.commit()
            print(f"[startup] Seeded default AdminUser: {username}")
    finally:
        db.close()


async def _queue_worker():
    while True:
        try:
            await asyncio.get_event_loop().run_in_executor(None, process_queue)
        except Exception as e:
            logger.error(f"Queue worker error: {e}")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    _seed_from_json()
    _seed_admin_user()
    task = asyncio.create_task(_queue_worker())
    yield
    task.cancel()


app = FastAPI(title="Sur-O-Bahare Music Academy", lifespan=lifespan)

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")


def _asset_hash(path: str) -> str:
    """Return a short content hash for cache-busting static assets."""
    try:
        with open(path, "rb") as f:
            return hashlib.md5(f.read()).hexdigest()[:8]
    except OSError:
        return "1"


templates.env.globals["style_v"] = _asset_hash("static/css/style.css")
templates.env.globals["main_js_v"] = _asset_hash("static/js/main.js")

app.include_router(enrollment.router)
app.include_router(auth.router)
app.include_router(admin_content.router)


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    """Serve the site favicon icon for browsers and search crawlers."""
    return FileResponse("static/images/favicon.ico", media_type="image/x-icon")


@app.get("/apple-touch-icon.png", include_in_schema=False)
async def apple_touch_icon():
    """Serve the Apple Touch Icon at the root path."""
    return FileResponse("static/images/apple-touch-icon.png", media_type="image/png")


@app.get("/media/{key:path}")
async def media_proxy(key: str):
    from bucket import _get_client, _BUCKET
    from fastapi import HTTPException
    client = _get_client()
    try:
        obj = client.get_object(Bucket=_BUCKET, Key=key)
        content_type = obj["ContentType"]
        body = obj["Body"]
        return StreamingResponse(
            body,
            media_type=content_type,
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )
    except Exception:
        raise HTTPException(
            status_code=404,
            detail="Media not found",
            headers={"Cache-Control": "no-store"},
        )


def get_content():
    """Load site content dictionary from storage."""
    return load_content()


def _get_site_origin(content: dict) -> str:
    """Resolve the canonical site origin URL."""
    seo = content.get("seo_settings", {}) or {}
    configured = (seo.get("site_url") or os.getenv("SITE_URL", "https://surobahare.com")).strip().rstrip("/")
    return configured or "https://surobahare.com"


def _build_page_context(content: dict) -> dict:
    """Build shared template context including resolved SEO, schemas, and analytics."""
    seo = content.get("seo_settings", {}) or {}
    contact_info = content.get("contact_info", {}) or {}
    mentor = content.get("about_snapshot", {}) or {}
    programs_list = (content.get("programs_teaser", {}) or {}).get("programs", [])

    site_origin = _get_site_origin(content)
    ga_id = (seo.get("ga_measurement_id") or os.getenv("GA_MEASUREMENT_ID", "")).strip()
    gsc_code = (seo.get("google_site_verification") or os.getenv("GOOGLE_SITE_VERIFICATION", "")).strip()

    raw_og = (seo.get("default_og_image") or "").strip()
    if raw_og.startswith("/"):
        og_image = f"{site_origin}{raw_og}"
    elif raw_og.startswith("http://") or raw_og.startswith("https://"):
        og_image = raw_og
    else:
        og_image = f"{site_origin}/static/images/favicon-512x512.png"

    logo_url = f"{site_origin}/static/images/favicon-512x512.png"
    same_as = [
        url.strip()
        for url in (seo.get("instagram_url"), seo.get("facebook_url"), seo.get("youtube_url"))
        if url and url.strip()
    ]

    bangalore_place = {
        "@type": "Place",
        "address": {
            "@type": "PostalAddress",
            "addressLocality": "Bengaluru",
            "addressRegion": "Karnataka",
            "addressCountry": "IN",
        },
    }

    course_items = []
    for prog in programs_list:
        if not prog.get("visible", True):
            continue
        title = (prog.get("title_en") or "").strip()
        desc = (prog.get("desc_en") or "").strip()
        if not title:
            continue
        course_items.append({
            "@type": "Course",
            "name": title,
            "description": desc,
            "provider": {
                "@type": "MusicSchool",
                "name": "Sur-O-Bahare Music Academy",
                "sameAs": f"{site_origin}/",
            },
            "hasCourseInstance": [
                {"@type": "CourseInstance", "courseMode": "online"},
                {"@type": "CourseInstance", "courseMode": "onsite", "location": bangalore_place},
            ],
        })

    music_school_schema = {
        "@context": "https://schema.org",
        "@type": "MusicSchool",
        "name": "Sur-O-Bahare Music Academy",
        "alternateName": "সুর-ও-বাহারে",
        "url": f"{site_origin}/",
        "logo": logo_url,
        "image": og_image,
        "description": (
            seo.get("home_description")
            or "Sur-O-Bahare Music Academy by Samayita Dey offers online vocal music classes across India and offline singing classes in Bangalore for kids."
        ),
        "founder": {
            "@type": "Person",
            "name": (mentor.get("mentor_name", {}) or {}).get("en") or "Samayita Dey",
            "jobTitle": (mentor.get("mentor_role", {}) or {}).get("en") or "Vocal Music Mentor & Founder",
        },
        "address": {
            "@type": "PostalAddress",
            "addressLocality": "Bengaluru",
            "addressRegion": "Karnataka",
            "addressCountry": "IN",
        },
        "areaServed": [
            {"@type": "Country", "name": "India"},
            {"@type": "City", "name": "Bengaluru"},
        ],
        "availableLanguage": ["English", "Bengali", "Hindi"],
    }

    phone = (contact_info.get("phone") or "").strip()
    email = (contact_info.get("email") or "").strip()
    if phone and "Add your" not in phone:
        music_school_schema["telephone"] = phone
    if email and "Add your" not in email:
        music_school_schema["email"] = email
    if same_as:
        music_school_schema["sameAs"] = same_as
    if course_items:
        music_school_schema["hasOfferCatalog"] = {
            "@type": "OfferCatalog",
            "name": "Vocal Music Programs",
            "itemListElement": course_items,
        }

    website_schema = {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "name": "Sur-O-Bahare Music Academy",
        "url": f"{site_origin}/",
    }

    return {
        "content": content,
        "seo_runtime": {
            "site_origin": site_origin,
            "ga_measurement_id": ga_id,
            "google_site_verification": gsc_code,
            "og_image": og_image,
            "has_custom_og_image": bool(raw_og),
            "music_school_schema": music_school_schema,
            "website_schema": website_schema,
        },
    }


@app.get("/robots.txt", include_in_schema=False)
async def robots_txt():
    """Serve robots.txt rules and sitemap reference for search crawlers."""
    origin = _get_site_origin(get_content())
    body = "\n".join([
        "User-agent: *",
        "Allow: /",
        "Disallow: /admin",
        "Disallow: /admin/",
        "Disallow: /enroll",
        "Disallow: /thankyou",
        f"Sitemap: {origin}/sitemap.xml",
        "",
    ])
    return PlainTextResponse(body, media_type="text/plain")


@app.get("/sitemap.xml", include_in_schema=False)
async def sitemap_xml():
    """Generate dynamic XML sitemap for all indexable public routes."""
    origin = _get_site_origin(get_content())
    today = date.today().isoformat()
    pages = [
        ("/", "weekly", "1.0"),
        ("/about", "monthly", "0.8"),
        ("/programs", "weekly", "0.9"),
        ("/gallery", "weekly", "0.8"),
        ("/contact", "monthly", "0.9"),
    ]
    urls = "\n".join(
        f"  <url>\n"
        f"    <loc>{origin}{path}</loc>\n"
        f"    <lastmod>{today}</lastmod>\n"
        f"    <changefreq>{freq}</changefreq>\n"
        f"    <priority>{prio}</priority>\n"
        f"  </url>"
        for path, freq, prio in pages
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{urls}\n"
        "</urlset>\n"
    )
    return Response(content=xml, media_type="application/xml")


@app.get("/")
async def home(request: Request):
    """Render the home page."""
    return templates.TemplateResponse(request, "index.html", _build_page_context(get_content()))


@app.get("/about")
async def about(request: Request):
    """Render the about mentor page."""
    return templates.TemplateResponse(request, "about.html", _build_page_context(get_content()))


@app.get("/programs")
async def programs(request: Request):
    """Render the music programs page."""
    return templates.TemplateResponse(request, "programs.html", _build_page_context(get_content()))


@app.get("/gallery")
async def gallery(request: Request):
    """Render the gallery page."""
    return templates.TemplateResponse(request, "gallery.html", _build_page_context(get_content()))


@app.get("/contact")
async def contact(request: Request):
    """Render the enrollment and contact page."""
    return templates.TemplateResponse(request, "contact.html", _build_page_context(get_content()))


@app.get("/thankyou")
async def thankyou(request: Request):
    """Render the post-enrollment thank you page."""
    return templates.TemplateResponse(
        request,
        "thankyou.html",
        _build_page_context(get_content()),
        headers={"X-Robots-Tag": "noindex, nofollow"},
    )
