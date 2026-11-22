import type { DetectionResult, FrameworkDetector } from "../../../shared/types";
import { hasEntry } from "../contextBuilder";
import { Evidence } from "../evidence";
import { pyDeclares, pyExec, pyModule, pyScript } from "../pythonTooling";
import { findPyEntry, pythonResult } from "./common";

const MIN = 40;

export const fastapiDetector: FrameworkDetector = {
  id: "fastapi",
  displayName: "FastAPI",
  priority: 10,
  detect(ctx): DetectionResult | null {
    if (!pyDeclares(ctx, "fastapi")) return null;
    const entry = findPyEntry(ctx, /FastAPI\s*\(/);
    const variable = entry?.text.match(/^(\w+)\s*=\s*FastAPI\s*\(/m)?.[1] ?? "app";
    const target = entry ? `${entry.module}:${variable}` : hasEntry(ctx, "app") ? "app.main:app" : "main:app";
    const ev = new Evidence()
      .add("fastapi is a declared dependency", 45)
      .addIf(pyDeclares(ctx, "uvicorn") || pyDeclares(ctx, "fastapi-cli"), "uvicorn is a declared dependency", 10)
      .addIf(entry, `${entry?.file} creates FastAPI()`, 30);
    if (ev.confidence < MIN) return null;
    const warnings: string[] = [];
    if (!entry) warnings.push(`No file calling FastAPI() found; guessing the entrypoint ${target}.`);
    if (!pyDeclares(ctx, "uvicorn") && !pyDeclares(ctx, "fastapi-cli")) warnings.push("uvicorn is not declared in your dependencies; add it (or fastapi[standard]) so the server can start.");
    return pythonResult(ctx, {
      id: "fastapi", displayName: "FastAPI", tier: "tier1", evidence: ev, ports: [8000], warnings,
      build: (d) => ({ id: "uvicorn-dev", label: `uvicorn ${target} --reload`, ...pyExec(d, "uvicorn", [target, "--reload"]) }),
    });
  },
};

export const djangoDetector: FrameworkDetector = {
  id: "django",
  displayName: "Django",
  priority: 10,
  detect(ctx): DetectionResult | null {
    if (!hasEntry(ctx, "manage.py")) return null;
    const manage = ctx.readText("manage.py") ?? "";
    const declared = pyDeclares(ctx, "django");
    const settings = /DJANGO_SETTINGS_MODULE/.test(manage);
    if (!declared && !settings) return null;
    const ev = new Evidence().add("manage.py is present", 30).addIf(declared, "django is a declared dependency", 40).addIf(settings, "manage.py sets DJANGO_SETTINGS_MODULE", 20);
    if (ev.confidence < MIN) return null;
    return pythonResult(ctx, {
      id: "django", displayName: "Django", tier: "tier1", evidence: ev, ports: [8000],
      build: (d) => ({ id: "django-runserver", label: "manage.py runserver", ...pyScript(d, "manage.py", ["runserver"]) }),
    });
  },
};

export const flaskDetector: FrameworkDetector = {
  id: "flask",
  displayName: "Flask",
  priority: 9,
  detect(ctx): DetectionResult | null {
    if (!pyDeclares(ctx, "flask")) return null;
    const entry = findPyEntry(ctx, /\bFlask\s*\(/);
    const module = entry?.module ?? "app";
    const ev = new Evidence().add("flask is a declared dependency", 45).addIf(entry, `${entry?.file} creates Flask()`, 30);
    if (ev.confidence < MIN) return null;
    return pythonResult(ctx, {
      id: "flask", displayName: "Flask", tier: "tier1", evidence: ev, ports: [5000],
      warnings: entry ? [] : ["No file calling Flask() found; assuming app.py."],
      build: (d) => ({ id: "flask-run", label: `flask --app ${module} run`, ...pyModule(d, "flask", ["--app", module, "run", "--debug", "--port", "5000"]) }),
    });
  },
};

export const streamlitDetector: FrameworkDetector = {
  id: "streamlit",
  displayName: "Streamlit",
  priority: 9,
  detect(ctx): DetectionResult | null {
    if (!pyDeclares(ctx, "streamlit")) return null;
    const entry = findPyEntry(ctx, /^\s*(import streamlit|from streamlit)/m);
    const file = entry?.file ?? "app.py";
    const ev = new Evidence().add("streamlit is a declared dependency", 50).addIf(entry, `${entry?.file} imports streamlit`, 30);
    if (ev.confidence < MIN) return null;
    return pythonResult(ctx, {
      id: "streamlit", displayName: "Streamlit", tier: "tier1", evidence: ev, ports: [8501],
      warnings: entry ? [] : ["No file importing streamlit found; assuming app.py."],
      build: (d) => ({ id: "streamlit-run", label: `streamlit run ${file}`, ...pyModule(d, "streamlit", ["run", file, "--server.headless", "true", "--server.port", "8501"]) }),
    });
  },
};
