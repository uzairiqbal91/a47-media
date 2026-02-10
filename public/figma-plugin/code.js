/**
 * Figma Template Exporter Plugin v2.0
 *
 * Exports ALL pages, ALL element types, and full visual data
 * (including image fills as base64, complete effect params,
 * strokes, gradient transforms, and component metadata).
 */
// Show the UI
figma.showUI(__html__, { width: 320, height: 440 });
// Track selection changes
figma.on('selectionchange', () => {
    const count = figma.currentPage.selection.length;
    figma.ui.postMessage({ type: 'selection-count', count });
});
// Send initial selection count
{
    const count = figma.currentPage.selection.length;
    figma.ui.postMessage({ type: 'selection-count', count });
}
// Handle messages from UI
figma.ui.onmessage = async (msg) => {
    if (msg.type === 'export-selected') {
        const nodes = figma.currentPage.selection.slice();
        if (nodes.length === 0) {
            figma.ui.postMessage({ type: 'export-error', message: 'No elements selected' });
            return;
        }
        await exportNodes(nodes, msg.exportDecorative, false);
    }
    if (msg.type === 'export-all') {
        await figma.currentPage.loadAsync();
        const nodes = figma.currentPage.children.slice();
        if (nodes.length === 0) {
            figma.ui.postMessage({ type: 'export-error', message: 'No elements found on this page' });
            return;
        }
        await exportNodes(nodes, msg.exportDecorative, false);
    }
    if (msg.type === 'export-all-pages') {
        await exportAllPages(msg.exportDecorative);
    }
};
// ─── Core Export Logic ───────────────────────────────────────────────
/**
 * Clone a node, export the clone as PNG, then remove the clone.
 * Workaround for Figma WASM bug where exportAsync fails on original node proxy.
 */
async function safeExportPng(node) {
    let clone = null;
    try {
        clone = node.clone();
        const bytes = await clone.exportAsync({ format: 'PNG' });
        return bytes;
    }
    catch (e) {
        console.warn(`safeExportPng failed for "${node.name}": ${e}`);
        return null;
    }
    finally {
        if (clone) {
            clone.remove();
        }
    }
}
/**
 * Export all pages in the document.
 */
async function exportAllPages(exportDecorative) {
    const pages = figma.root.children;
    figma.ui.postMessage({
        type: 'export-progress',
        message: `Exporting ${pages.length} page(s)...`,
    });
    const result = {
        plugin_version: '2.0',
        export_date: new Date().toISOString().split('T')[0],
        source_file: figma.root.name,
        pages: [],
    };
    let totalLayers = 0;
    for (let p = 0; p < pages.length; p++) {
        const page = pages[p];
        figma.ui.postMessage({
            type: 'export-progress',
            message: `Loading page ${p + 1}/${pages.length}: "${page.name}"`,
        });
        await page.loadAsync();
        const pageData = {
            name: page.name,
            id: page.id,
            frames: [],
        };
        const topNodes = page.children;
        for (let i = 0; i < topNodes.length; i++) {
            const node = topNodes[i];
            figma.ui.postMessage({
                type: 'export-progress',
                message: `Page ${p + 1}/${pages.length} "${page.name}" — element ${i + 1}/${topNodes.length}: "${node.name}"`,
            });
            const frameData = await exportTopLevelNode(node, exportDecorative);
            if (frameData) {
                pageData.frames.push(frameData);
                totalLayers += 1 + countNestedChildren(frameData.children);
            }
        }
        result.pages.push(pageData);
    }
    const json = JSON.stringify(result, null, 2);
    figma.ui.postMessage({
        type: 'export-complete',
        pageCount: result.pages.length,
        frameCount: result.pages.reduce((sum, p) => sum + p.frames.length, 0),
        layerCount: totalLayers,
        json: json,
    });
}
/**
 * Export a set of nodes from the current page (selected or all on page).
 */
async function exportNodes(nodes, exportDecorative, _isMultiPage) {
    figma.ui.postMessage({
        type: 'export-progress',
        message: `Exporting ${nodes.length} element(s)...`,
    });
    await figma.currentPage.loadAsync();
    const result = {
        plugin_version: '2.0',
        export_date: new Date().toISOString().split('T')[0],
        source_file: figma.root.name,
        pages: [
            {
                name: figma.currentPage.name,
                id: figma.currentPage.id,
                frames: [],
            },
        ],
    };
    let totalLayers = 0;
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        figma.ui.postMessage({
            type: 'export-progress',
            message: `Processing element ${i + 1}/${nodes.length}: "${node.name}"`,
        });
        const frameData = await exportTopLevelNode(node, exportDecorative);
        if (frameData) {
            result.pages[0].frames.push(frameData);
            totalLayers += 1 + countNestedChildren(frameData.children);
        }
    }
    const json = JSON.stringify(result, null, 2);
    figma.ui.postMessage({
        type: 'export-complete',
        pageCount: 1,
        frameCount: result.pages[0].frames.length,
        layerCount: totalLayers,
        json: json,
    });
}
/**
 * Export any top-level node as an ExportedFrame.
 * Handles FRAME, COMPONENT, COMPONENT_SET, SECTION, GROUP, INSTANCE,
 * and loose shapes (RECTANGLE, ELLIPSE, VECTOR, etc.).
 */
async function exportTopLevelNode(node, exportDecorative) {
    if (!node.visible)
        return null;
    const frameData = {
        name: node.name,
        id: node.id,
        type: node.type,
        width: Math.round(node.width),
        height: Math.round(node.height),
        background: [],
        children: [],
    };
    // Extract background fills
    if ('fills' in node && Array.isArray(node.fills)) {
        frameData.background = await serializeFills(node.fills);
    }
    // Component metadata
    if (node.type === 'COMPONENT') {
        frameData.componentKey = node.key;
        frameData.description = node.description || undefined;
    }
    // Container nodes — recurse into children
    if ('children' in node) {
        const container = node;
        for (const child of container.children) {
            const layerData = await extractNode(child, exportDecorative);
            if (layerData) {
                frameData.children.push(layerData);
            }
        }
    }
    // Post-process: for containers with nested images (e.g. mask/clip groups),
    // inject a synthetic RECTANGLE child with the IMAGE fill so the backend
    // can classify it as a swappable image layer. The original mask group
    // stays as decorative for the clip shape overlay.
    var newChildren = [];
    for (var ci = 0; ci < frameData.children.length; ci++) {
        var child = frameData.children[ci];
        if (child.containsImage && child.imageNodeId) {
            var imageFills = child.fills.filter(function (f) { return f.type === 'IMAGE'; });
            if (imageFills.length > 0) {
                // Replace the mask group with a synthetic RECTANGLE image node
                var syntheticImage = {
                    name: child.imageNodeName || (child.name + ' Image'),
                    id: child.imageNodeId,
                    type: 'RECTANGLE',
                    x: child.x,
                    y: child.y,
                    width: child.width,
                    height: child.height,
                    fills: imageFills,
                    visible: true,
                    opacity: child.opacity || 1,
                    sourceGroupId: child.id,
                };
                // Export the clip mask shape as a PNG for backend masking
                if (child.maskNodeId) {
                    try {
                        var maskNode = await figma.getNodeByIdAsync(child.maskNodeId);
                        if (maskNode) {
                            var maskBytes = await safeExportPng(maskNode);
                            if (maskBytes) {
                                syntheticImage.clipMask = uint8ArrayToBase64(maskBytes);
                                var frameAbsX = node.absoluteTransform[0][2];
                                var frameAbsY = node.absoluteTransform[1][2];
                                syntheticImage.clipMaskBounds = {
                                    x: Math.round(maskNode.absoluteTransform[0][2] - frameAbsX),
                                    y: Math.round(maskNode.absoluteTransform[1][2] - frameAbsY),
                                    width: Math.round(maskNode.width),
                                    height: Math.round(maskNode.height),
                                };
                            }
                        }
                    } catch (e) {
                        console.warn('Failed to export clip mask: ' + e);
                    }
                }
                if (child.layerPreview) {
                    syntheticImage.layerPreview = child.layerPreview;
                }
                if (child.exportedImage) {
                    syntheticImage.exportedImage = child.exportedImage;
                }
                newChildren.push(syntheticImage);
                continue; // skip the original mask group
            }
        }
        newChildren.push(child);
    }
    frameData.children = newChildren;
    // Export frame preview
    const frameBytes = await safeExportPng(node);
    if (frameBytes) {
        frameData.framePreview = uint8ArrayToBase64(frameBytes);
    }
    return frameData;
}
function countNestedChildren(children) {
    let count = children.length;
    for (const child of children) {
        if (child.children) {
            count += countNestedChildren(child.children);
        }
    }
    return count;
}
// ─── Node Extraction ─────────────────────────────────────────────────
async function extractNode(node, exportDecorative) {
    // Skip invisible layers
    if (!node.visible)
        return null;
    // For rotated elements, node.x/y are the transform origin, not the visual
    // top-left corner. Compute the actual bounding box so exported PNGs are
    // placed at the correct position with the correct dimensions.
    const isRotated = 'rotation' in node && Math.abs(node.rotation) > 0.01;
    const bounds = isRotated ? getVisualBounds(node) : null;
    const data = {
        name: node.name,
        id: node.id,
        type: node.type,
        x: Math.round(bounds ? bounds.x : node.x),
        y: Math.round(bounds ? bounds.y : node.y),
        width: Math.round(bounds ? bounds.width : node.width),
        height: Math.round(bounds ? bounds.height : node.height),
        fills: [],
        visible: node.visible,
        opacity: 'opacity' in node ? node.opacity : 1,
    };
    // Export rotation and transform (needed for correct positioning of rotated elements)
    if ('rotation' in node) {
        data.rotation = node.rotation;
    }
    if ('relativeTransform' in node) {
        const t = node.relativeTransform;
        data.relativeTransform = [[t[0][0], t[0][1], t[0][2]], [t[1][0], t[1][1], t[1][2]]];
    }
    // Extract fills (with image base64)
    if ('fills' in node && Array.isArray(node.fills)) {
        data.fills = await serializeFills(node.fills);
    }
    // Extract strokes
    if ('strokes' in node && Array.isArray(node.strokes) && node.strokes.length > 0) {
        data.strokes = await serializeFills(node.strokes);
    }
    if ('strokeWeight' in node && typeof node.strokeWeight === 'number') {
        data.strokeWeight = node.strokeWeight;
    }
    if ('strokeAlign' in node) {
        data.strokeAlign = node.strokeAlign;
    }
    // Extract corner radius
    if ('cornerRadius' in node && typeof node.cornerRadius === 'number') {
        data.cornerRadius = node.cornerRadius;
    }
    // Extract effects with full parameters
    if ('effects' in node && Array.isArray(node.effects) && node.effects.length > 0) {
        data.effects = serializeEffects(node.effects);
    }
    // ── TEXT nodes ──
    if (node.type === 'TEXT') {
        data.characters = node.characters;
        const fontName = node.fontName;
        if (fontName !== figma.mixed) {
            data.fontFamily = fontName.family;
            data.fontStyle = fontName.style;
            data.fontWeight = getFontWeight(fontName.style);
        }
        else {
            const firstFont = node.getRangeFontName(0, 1);
            data.fontFamily = firstFont.family;
            data.fontStyle = firstFont.style;
            data.fontWeight = getFontWeight(firstFont.style);
        }
        const fontSize = node.fontSize;
        if (fontSize !== figma.mixed) {
            data.fontSize = fontSize;
        }
        else {
            data.fontSize = node.getRangeFontSize(0, 1);
        }
        const lineHeight = node.lineHeight;
        if (lineHeight !== figma.mixed) {
            if (lineHeight.unit === 'PIXELS') {
                data.lineHeight = lineHeight.value;
            }
            else if (lineHeight.unit === 'PERCENT') {
                data.lineHeight = (lineHeight.value / 100) * (data.fontSize || 16);
            }
            else {
                data.lineHeight = 'AUTO';
            }
        }
        const letterSpacing = node.letterSpacing;
        if (letterSpacing !== figma.mixed) {
            data.letterSpacing = letterSpacing.value;
        }
        data.textAlign = node.textAlignHorizontal;
    }
    // ── COMPONENT metadata ──
    if (node.type === 'COMPONENT') {
        data.componentKey = node.key;
        data.description = node.description || undefined;
    }
    // ── INSTANCE metadata ──
    if (node.type === 'INSTANCE') {
        const instance = node;
        if (instance.mainComponent) {
            data.componentId = instance.mainComponent.id;
        }
    }
    // ── Container nodes with children ──
    if (node.type === 'GROUP' ||
        node.type === 'FRAME' ||
        node.type === 'COMPONENT' ||
        node.type === 'INSTANCE' ||
        node.type === 'COMPONENT_SET' ||
        node.type === 'SECTION') {
        const containerNode = node;
        if ('clipsContent' in containerNode) {
            data.clipsContent = containerNode.clipsContent;
        }
        data.children = [];
        for (const child of containerNode.children) {
            const childData = await extractNode(child, exportDecorative);
            if (childData) {
                data.children.push(childData);
            }
        }
    }
    // ── BOOLEAN_OPERATION also has children ──
    if (node.type === 'BOOLEAN_OPERATION') {
        const boolNode = node;
        data.children = [];
        for (const child of boolNode.children) {
            const childData = await extractNode(child, exportDecorative);
            if (childData) {
                data.children.push(childData);
            }
        }
    }
    // ── Detect nested image fills inside container nodes ──
    // If a GROUP/FRAME has no direct IMAGE fill but contains a large image
    // (e.g. clipped photo), promote the image fill to the container level so
    // the backend can classify it as a swappable image layer.
    if ((node.type === 'GROUP' || node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE') &&
        !data.fills.some(function (f) { return f.type === 'IMAGE'; })) {
        var dominantImage = findDominantImageFill(node);
        if (dominantImage) {
            data.containsImage = true;
            data.imageNodeId = dominantImage.node.id;
            data.imageNodeName = dominantImage.node.name;
            // Find the mask/clip shape so we can export it later
            var maskShape = findMaskShapeNode(node);
            if (maskShape) {
                data.maskNodeId = maskShape.id;
            }
            // Promote the image fill so the backend sees it on this node
            var promotedFill = {
                type: 'IMAGE',
                imageHash: dominantImage.fill.imageHash,
                scaleMode: dominantImage.fill.scaleMode,
                promoted: true, // flag so backend knows this was lifted from a child
            };
            if (dominantImage.fill.imageHash) {
                try {
                    var image = figma.getImageByHash(dominantImage.fill.imageHash);
                    if (image && typeof image.getBytesAsync === 'function') {
                        var bytes = await image.getBytesAsync();
                        if (bytes && bytes.length > 0) {
                            promotedFill.imageData = uint8ArrayToBase64(bytes);
                        }
                    }
                }
                catch (e) {
                    console.warn('Failed to export nested image: ' + e);
                }
            }
            data.fills.push(promotedFill);
        }
    }
    // ── Export decorative layers as base64 PNG ──
    if (exportDecorative && shouldExportAsImage(node)) {
        const bytes = await safeExportPng(node);
        if (bytes) {
            data.exportedImage = uint8ArrayToBase64(bytes);
        }
    }
    // ── Export layer preview for template editor (all layer types) ──
    const previewBytes = await safeExportPng(node);
    if (previewBytes) {
        data.layerPreview = uint8ArrayToBase64(previewBytes);
    }
    return data;
}
// ─── Helper Functions ────────────────────────────────────────────────
/**
 * Serialize paint fills, including base64 image data for IMAGE fills.
 */
async function serializeFills(fills) {
    var _a;
    const results = [];
    for (const fill of fills) {
        if (fill.visible === false)
            continue;
        const result = { type: fill.type };
        if (fill.type === 'SOLID') {
            result.color = {
                r: roundTo(fill.color.r, 4),
                g: roundTo(fill.color.g, 4),
                b: roundTo(fill.color.b, 4),
            };
            result.opacity = (_a = fill.opacity) !== null && _a !== void 0 ? _a : 1;
        }
        if (fill.type === 'IMAGE') {
            result.imageHash = fill.imageHash;
            result.scaleMode = fill.scaleMode;
            // Export actual image bytes as base64
            if (fill.imageHash) {
                try {
                    const image = figma.getImageByHash(fill.imageHash);
                    if (image && typeof image.getBytesAsync === 'function') {
                        const bytes = await image.getBytesAsync();
                        if (bytes && bytes.length > 0) {
                            result.imageData = uint8ArrayToBase64(bytes);
                        }
                    }
                }
                catch (e) {
                    console.warn(`Failed to export image ${fill.imageHash}: ${e}`);
                }
            }
        }
        if (fill.type === 'GRADIENT_LINEAR' ||
            fill.type === 'GRADIENT_RADIAL' ||
            fill.type === 'GRADIENT_ANGULAR' ||
            fill.type === 'GRADIENT_DIAMOND') {
            result.gradientStops = fill.gradientStops.map((stop) => ({
                position: roundTo(stop.position, 4),
                color: {
                    r: roundTo(stop.color.r, 4),
                    g: roundTo(stop.color.g, 4),
                    b: roundTo(stop.color.b, 4),
                    a: roundTo(stop.color.a, 4),
                },
            }));
            // Include gradient transform matrix
            if (fill.gradientTransform) {
                result.gradientTransform = fill.gradientTransform;
            }
        }
        results.push(result);
    }
    return results;
}
/**
 * Serialize effects with full parameters (blur radius, shadow offset/color/spread).
 */
function serializeEffects(effects) {
    return effects.map((e) => {
        var _a;
        const result = {
            type: e.type,
            visible: e.visible,
        };
        if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
            result.radius = e.radius;
        }
        if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
            const shadow = e;
            result.color = {
                r: roundTo(shadow.color.r, 4),
                g: roundTo(shadow.color.g, 4),
                b: roundTo(shadow.color.b, 4),
                a: roundTo(shadow.color.a, 4),
            };
            result.offset = {
                x: shadow.offset.x,
                y: shadow.offset.y,
            };
            result.radius = shadow.radius;
            result.spread = (_a = shadow.spread) !== null && _a !== void 0 ? _a : 0;
        }
        return result;
    });
}
function getFontWeight(style) {
    const s = style.toLowerCase();
    if (s.includes('thin') || s.includes('hairline'))
        return 100;
    if (s.includes('extralight') || s.includes('ultralight'))
        return 200;
    if (s.includes('light'))
        return 300;
    if (s.includes('regular') || s.includes('normal') || s === 'roman')
        return 400;
    if (s.includes('medium'))
        return 500;
    if (s.includes('semibold') || s.includes('demibold'))
        return 600;
    if (s.includes('extrabold') || s.includes('ultrabold'))
        return 800;
    if (s.includes('bold'))
        return 700;
    if (s.includes('black') || s.includes('heavy'))
        return 900;
    return 400;
}
function shouldExportAsImage(node) {
    if (node.type === 'TEXT')
        return false;
    // Rotated elements must be exported as images — their bounding box coords
    // don't match the visual position, so we need the pre-rendered PNG
    if ('rotation' in node && Math.abs(node.rotation) > 0.01)
        return true;
    // Layers named [static] are always exported as decorative images
    if (node.name.toLowerCase().includes('[static]'))
        return true;
    if ((node.type === 'RECTANGLE' || node.type === 'ROUNDED_RECTANGLE') && 'fills' in node) {
        const fills = node.fills;
        const hasImageFill = fills.some((f) => f.type === 'IMAGE' && f.visible !== false);
        if (hasImageFill) {
            if (node.width > 200 || node.height > 200)
                return false;
        }
    }
    if (node.type === 'VECTOR' ||
        node.type === 'STAR' ||
        node.type === 'POLYGON' ||
        node.type === 'ELLIPSE' ||
        node.type === 'LINE' ||
        node.type === 'BOOLEAN_OPERATION') {
        return true;
    }
    if ((node.type === 'RECTANGLE' || node.type === 'ROUNDED_RECTANGLE') && 'fills' in node) {
        const fills = node.fills;
        const hasSolidOrGradient = fills.some((f) => (f.type === 'SOLID' || f.type.startsWith('GRADIENT')) &&
            f.visible !== false);
        if (hasSolidOrGradient)
            return true;
    }
    if (node.type === 'GROUP')
        return true;
    return false;
}
function uint8ArrayToBase64(bytes) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let result = '';
    const len = bytes.length;
    for (let i = 0; i < len; i += 3) {
        const a = bytes[i];
        const b = i + 1 < len ? bytes[i + 1] : 0;
        const c = i + 2 < len ? bytes[i + 2] : 0;
        result += chars[a >> 2];
        result += chars[((a & 3) << 4) | (b >> 4)];
        result += i + 1 < len ? chars[((b & 15) << 2) | (c >> 6)] : '=';
        result += i + 2 < len ? chars[c & 63] : '=';
    }
    return result;
}
/**
 * Recursively search a node's children for a single dominant image fill.
 * "Dominant" means a RECTANGLE / ROUNDED_RECTANGLE with an IMAGE fill whose
 * dimensions exceed 200 px on at least one axis.  Returns { node, fill } or null.
 */
function findDominantImageFill(node) {
    // Check this node's own fills
    if ('fills' in node && Array.isArray(node.fills)) {
        const imageFill = node.fills.find(function (f) { return f.type === 'IMAGE' && f.visible !== false; });
        if (imageFill && (node.width > 200 || node.height > 200)) {
            return { node: node, fill: imageFill };
        }
    }
    // Recurse into children
    if ('children' in node && Array.isArray(node.children)) {
        for (var i = 0; i < node.children.length; i++) {
            var child = node.children[i];
            if (!child.visible) continue;
            var result = findDominantImageFill(child);
            if (result) return result;
        }
    }
    return null;
}
/**
 * Find the mask/clip shape node inside a group.
 * Handles SVG clip paths (GROUP named "clippath" containing VECTOR),
 * Figma-native masks (child with isMask: true), and shape fallbacks.
 */
function findMaskShapeNode(groupNode) {
    if (!('children' in groupNode)) return null;
    var children = groupNode.children;

    // Pattern 1: SVG clip path group
    for (var i = 0; i < children.length; i++) {
        var c = children[i];
        if (c.type === 'GROUP' && c.name.toLowerCase().includes('clippath')) {
            if ('children' in c) {
                for (var j = 0; j < c.children.length; j++) {
                    if (c.children[j].type === 'VECTOR') return c.children[j];
                }
            }
            return c;
        }
    }

    // Pattern 2: Figma-native mask (isMask: true)
    for (var i = 0; i < children.length; i++) {
        if (children[i].isMask) return children[i];
    }

    // Pattern 3: First shape node (VECTOR, ELLIPSE, etc.)
    for (var i = 0; i < children.length; i++) {
        var t = children[i].type;
        if (t === 'VECTOR' || t === 'ELLIPSE' || t === 'POLYGON' ||
            t === 'STAR' || t === 'BOOLEAN_OPERATION') {
            return children[i];
        }
    }

    return null;
}
/**
 * Compute the axis-aligned bounding box for a node using its relativeTransform.
 * For rotated nodes, node.x/y give the transform origin (not the visual top-left),
 * and node.width/height are the untransformed dimensions (not the bounding box size).
 * This function returns the correct visual bounding box for placing exported PNGs.
 */
function getVisualBounds(node) {
    if (!('relativeTransform' in node) || !node.relativeTransform) {
        return { x: node.x, y: node.y, width: node.width, height: node.height };
    }
    const t = node.relativeTransform;
    const w = node.width;
    const h = node.height;
    // Transform the 4 corners of the untransformed rect into parent space
    const corners = [
        { x: t[0][0] * 0 + t[0][1] * 0 + t[0][2], y: t[1][0] * 0 + t[1][1] * 0 + t[1][2] },
        { x: t[0][0] * w + t[0][1] * 0 + t[0][2], y: t[1][0] * w + t[1][1] * 0 + t[1][2] },
        { x: t[0][0] * w + t[0][1] * h + t[0][2], y: t[1][0] * w + t[1][1] * h + t[1][2] },
        { x: t[0][0] * 0 + t[0][1] * h + t[0][2], y: t[1][0] * 0 + t[1][1] * h + t[1][2] },
    ];
    const xs = corners.map(c => c.x);
    const ys = corners.map(c => c.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    return {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
    };
}
function roundTo(num, decimals) {
    const factor = Math.pow(10, decimals);
    return Math.round(num * factor) / factor;
}
