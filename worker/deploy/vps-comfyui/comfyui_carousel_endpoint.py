"""
ComfyUI Carousel Render Endpoint
Paste this into /home/comfyui/ComfyUI/figma_converter/main.py

Adds: POST /api/comfyui/render-slide
  - Accepts carousel template_id + inputs + storage_config
  - Calls carousel_workflow_builder.js via node subprocess
  - Submits workflow to ComfyUI, polls for completion
  - Downloads rendered image, uploads to Supabase
  - Returns permanent image URL
"""

# ─── Add these imports at the top of main.py ─────────────────────────
# import subprocess  (add to existing imports)

# ─── Add this request model after existing models ────────────────────

class CarouselRenderRequest(BaseModel):
    template_id: str
    inputs: dict[str, str]
    storage_config: StorageConfig
    omit_text: bool = False
    layer_overrides: dict | None = None


# ─── Add this endpoint before the internal helpers section ───────────

CAROUSEL_BUILDER_PATH = os.path.join(
    os.path.dirname(__file__), "carousel_workflow_builder.js"
)


@app.post("/api/comfyui/render-slide")
async def render_carousel_slide(req: CarouselRenderRequest):
    """Render a single carousel slide via ComfyUI.

    Uses the ported n8n workflow builder (carousel_workflow_builder.js)
    to build the ComfyUI workflow JSON, submits to ComfyUI at localhost:8188,
    polls for completion, downloads the rendered image, and uploads to
    the caller's Supabase bucket.

    Returns:
        {"image_url": "https://...supabase.co/.../rendered.png"}
    """
    import subprocess

    print(f"[comfyui/render-slide] template={req.template_id}, inputs={list(req.inputs.keys())}, omit_text={req.omit_text}")

    # 1. Build workflow via node subprocess
    builder_payload = {
        "template_id": req.template_id,
        "inputs": req.inputs,
    }
    if req.omit_text:
        builder_payload["omit_text"] = True
    if req.layer_overrides:
        builder_payload["layer_overrides"] = req.layer_overrides

    builder_input = json.dumps(builder_payload)

    try:
        result = subprocess.run(
            ["node", CAROUSEL_BUILDER_PATH, builder_input],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=500, detail="Workflow builder timed out")
    except FileNotFoundError:
        raise HTTPException(
            status_code=500,
            detail="Node.js not found — required for carousel workflow builder",
        )

    if result.returncode != 0:
        error_msg = result.stderr.strip()
        try:
            error_data = json.loads(error_msg)
            error_msg = error_data.get("error", error_msg)
        except json.JSONDecodeError:
            pass
        print(f"[comfyui/render-slide] Workflow builder error: {error_msg}")
        raise HTTPException(status_code=400, detail=f"Workflow builder: {error_msg}")

    try:
        workflow = json.loads(result.stdout)
    except json.JSONDecodeError:
        print(f"[comfyui/render-slide] Invalid JSON from builder: {result.stdout[:200]}")
        raise HTTPException(
            status_code=500, detail="Workflow builder returned invalid JSON"
        )

    print(f"[comfyui/render-slide] Workflow built, {len(workflow.get('prompt', {}))} nodes")

    # 2. Submit to ComfyUI
    try:
        response = requests.post(
            f"{COMFYUI_URL}/prompt",
            json=workflow,
            timeout=30,
        )
        response.raise_for_status()
        prompt_result = response.json()
        prompt_id = prompt_result.get("prompt_id")
    except requests.ConnectionError:
        raise HTTPException(
            status_code=502, detail="Cannot connect to ComfyUI at localhost:8188"
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"ComfyUI submission failed: {e}")

    if not prompt_id:
        raise HTTPException(status_code=502, detail="ComfyUI did not return a prompt_id")

    print(f"[comfyui/render-slide] ComfyUI accepted prompt {prompt_id}")

    # 3. Poll for completion and download image
    try:
        image_bytes = _poll_and_download(prompt_id, timeout=90)
    except HTTPException:
        raise
    except Exception as e:
        print(f"[comfyui/render-slide] Poll/download failed: {e}")
        raise HTTPException(
            status_code=502, detail=f"Failed to download rendered image: {e}"
        )

    print(f"[comfyui/render-slide] Got {len(image_bytes)} bytes")

    # 4. Upload to caller's Supabase bucket
    sc = req.storage_config.model_dump()
    timestamp = int(time.time())
    subfolder = "textfree/" if req.omit_text else ""
    upload_path = f"{sc['path_prefix']}/{subfolder}{req.template_id}_{timestamp}.png"

    from .storage import _resolve_config, _upload_file

    supa_url, supa_key, bucket, public_url = _resolve_config(sc)
    _upload_file(upload_path, image_bytes, "image/png", supa_url, supa_key, bucket)

    image_url = f"{public_url}/{upload_path}"
    print(f"[comfyui/render-slide] Uploaded to {image_url}")

    return {"image_url": image_url}
