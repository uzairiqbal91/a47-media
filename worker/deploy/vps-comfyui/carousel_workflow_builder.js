/**
 * n8n Function Node: Dynamic ComfyUI Workflow Builder v2
 *
 * Supports 21 templates: breaking_news_text, breaking_news_sad, breaking_news_neutral, breaking_news_shape,
 * news_carousel_1, news_carousel_2, news_carousel_4, news_carousel_5, news_carousel_6,
 * lifestyle_1, lifestyle_2, timeline_1, timeline_2, timeline_3, timeline_4,
 * instagram_post_9, instagram_post_12, end_slide_1, end_slide_2, end_slide_3, end_slide_4
 *
 * This code goes into an n8n Function node to dynamically build ComfyUI workflows.
 *

 $input.first().json.search_query
 * INPUT (from previous node or webhook):
 * {
 *   "template_id": "breaking_news_sad",
 *   "text here": "my goodness we are going to the moon",  // mapped to headline
 *   "subtext": "optional subtitle text",                   // for news_carousel templates, mapped to subtitle
 *   "credit_sources": "anonymous",                         // optional, mapped to credit
 *   "base_image_URL": "https://...",                       // required for has_base_image templates
 *   "logo link": "https://...",                            // always required
 *   "date": "May 2025",                                    // for timeline_2, timeline_3, timeline_4 templates
 *   // end_slide templates are fully static — no dynamic inputs needed
 * }
 *
 * OUTPUT: Complete ComfyUI workflow JSON ready for /prompt endpoint
 */

// ============================================================================
// CONFIGURATION - Update these for your setup
// ============================================================================

const CONFIG = {
    fonts_folder: "/home/comfyui/ComfyUI/fonts"
};

// Convert Figma node ID to pre-exported PNG filename
// e.g. "781:2767" -> "figma_781_2767.png"
function getFigmaLayerFilename(nodeId) {
    return "figma_" + nodeId.replace(":", "_") + ".png";
}

// ============================================================================
// TEMPLATE CATEGORIES - Keep in sync with n8n_ai_agent_prompts.json and
//                       n8n_dynamic_carousel_workflow.js
// ============================================================================

// Text-only templates (no image_url required)
const TEXT_ONLY_TEMPLATES = [
    'breaking_news_text',
    'news_carousel_4',
    'lifestyle_1',
    'lifestyle_2',
    'instagram_post_12',
    'end_slide_1',
    'end_slide_2',
    'end_slide_3',
    'end_slide_4'
];

// Image-based templates (require image_url)
const IMAGE_BASED_TEMPLATES = [
    'breaking_news_sad',
    'breaking_news_neutral',
    'news_carousel_1',
    'news_carousel_2',
    'news_carousel_5',
    'news_carousel_6',
    'timeline_1',
    'timeline_2',
    'timeline_3',
    'timeline_4',
    'instagram_post_9'
];

// ============================================================================
// TEMPLATE DEFINITIONS - From master_templates.json (tested and verified)
// ============================================================================

const TEMPLATES = {
    "breaking_news_text": {
        "name": "Breaking News - Text",
        "has_base_image": false,
        "apply_grayscale": false,
        "frame": {
            "node_id": "768:2601",
            "width": 1080,
            "height": 1350
        },
        "layers": {
            "logo": {
                "node_id": "768:2602",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "768:2622",
                "position": { "x": 60, "y": 565 },
                "dimensions": { "width": 796, "height": 305 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "logo_url"]
    },

    "breaking_news_sad": {
        "name": "Breaking News - Sad",
        "has_base_image": true,
        "apply_grayscale": true,
        "frame": {
            "node_id": "768:2682",
            "width": 1080,
            "height": 1350
        },
        "layers": {
            "rectangle": {
                "node_id": "768:2712",
                "position": { "x": 0, "y": 0 }
            },
            "logo": {
                "node_id": "768:2687",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "banner_frame": {
                "node_id": "768:2707",
                "position": { "x": 60, "y": 832 }
            },
            "text_box": {
                "node_id": "768:2706",
                "position": { "x": 60, "y": 922 },
                "dimensions": { "width": 796, "height": 305 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2614",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    "breaking_news_neutral": {
        "name": "Breaking News - Neutral",
        "has_base_image": true,
        "apply_grayscale": false,
        "frame": {
            "node_id": "781:2883",
            "width": 1080,
            "height": 1350
        },
        "layers": {
            "rectangle": {
                "node_id": "781:2885",
                "position": { "x": 0, "y": 0 }
            },
            "logo": {
                "node_id": "781:2886",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "banner_frame": {
                "node_id": "781:2906",
                "position": { "x": 60, "y": 895 }
            },
            "text_box": {
                "node_id": "781:2905",
                "position": { "x": 60, "y": 985 },
                "dimensions": { "width": 960, "height": 235 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2908",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    "news_carousel_1": {
        "name": "News Carousel - 1",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_gradient",
        "frame": {
            "node_id": "768:2950",
            "width": 1080,
            "height": 1350,
            "background_color": "#0d5257"
        },
        "layers": {
            "base_image": {
                "node_id": "768:2951",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "gradient_overlay": {
                "node_id": "768:2952",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "logo": {
                "node_id": "768:2953",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "768:2972",
                "position": { "x": 60, "y": 876 },
                "dimensions": { "width": 796, "height": 274 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "768:2989",
                "position": { "x": 60, "y": 1180 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "subtitle": {
                "node_id": "768:2974",
                "position": { "x": 60, "y": 1210 },
                "dimensions": { "width": 800, "height": 43 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2596",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "subtitle", "image_url"]
    },

    "news_carousel_2": {
        "name": "News Carousel - 2",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_gradient",
        "frame": {
            "node_id": "768:2992",
            "width": 1080,
            "height": 1350,
            "background_color": "#0d5257"
        },
        "layers": {
            "base_image": {
                "node_id": "768:2993",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "gradient_overlay": {
                "node_id": "768:2994",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "logo": {
                "node_id": "768:2995",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "768:3014",
                "position": { "x": 60, "y": 1076 },
                "dimensions": { "width": 960, "height": 179 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2600",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    // breaking_news_shape - Uses masked_image workflow
    // LIMITATION: Image from Figma is static (clip_path_group exports at wrong size 1313x909)
    // But headline, credit, and logo work correctly
    "breaking_news_shape": {
        "name": "Breaking News - Shape",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "masked_image",
        "frame": {
            "node_id": "781:2941",
            "width": 1080,
            "height": 1350,
            "background_color": "#0a0a1f"
        },
        "layers": {
            "clippath": {
                "node_id": "781:2943",
                "position": { "x": 0, "y": 0 }
            },
            "banner_frame": {
                "node_id": "781:2978",
                "position": { "x": 60, "y": 933 }
            },
            "logo": {
                "node_id": "781:2948",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "781:2967",
                "position": { "x": 60, "y": 1018 },
                "dimensions": { "width": 960, "height": 221 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2970",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "logo_url"]
    },

    // news_carousel_4 - Text-only quote template with decorative elements
    "news_carousel_4": {
        "name": "News Carousel - 4",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "quote_text_only",
        "frame": {
            "node_id": "781:2526",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122e"
        },
        "layers": {
            "logo": {
                "node_id": "781:2529",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "781:2588",
                "position": { "x": 60, "y": 329 },
                "dimensions": { "width": 798, "height": 135 },
                "color": "#F5F6FC"
            },
            "subtitle": {
                "node_id": "781:2548",
                "position": { "x": 60, "y": 494 },
                "dimensions": { "width": 796, "height": 527 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "781:2589",
                "position": { "x": 60, "y": 1077 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "quote_marks": {
                "node_id": "781:2737",
                "position": { "x": 758, "y": 1110 }
            }
        },
        "inputs_required": ["headline", "subtitle", "logo_url"]
    },

    // news_carousel_5 - Image-based with gradient overlay (similar to news_carousel_2)
    "news_carousel_5": {
        "name": "News Carousel - 5",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_gradient",
        "frame": {
            "node_id": "781:2618",
            "width": 1080,
            "height": 1350,
            "background_color": "#0d5257"
        },
        "layers": {
            "base_image": {
                "node_id": "781:2619",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "gradient_overlay": {
                "node_id": "781:2620",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "logo": {
                "node_id": "781:2621",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "781:2640",
                "position": { "x": 60, "y": 1016 },
                "dimensions": { "width": 960, "height": 239 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2641",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    // news_carousel_6 - Image-based with gradient overlay (identical structure to news_carousel_5)
    "news_carousel_6": {
        "name": "News Carousel - 6",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_gradient",
        "frame": {
            "node_id": "781:2690",
            "width": 1080,
            "height": 1350,
            "background_color": "#0d5257"
        },
        "layers": {
            "base_image": {
                "node_id": "781:2691",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "gradient_overlay": {
                "node_id": "781:2692",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "logo": {
                "node_id": "781:2693",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "781:2712",
                "position": { "x": 60, "y": 1016 },
                "dimensions": { "width": 960, "height": 239 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2713",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    // lifestyle_1 - Image-based with decorative vector shape
    "lifestyle_1": {
        "name": "Lifestyle Carousel - 1",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_shape",
        "frame": {
            "node_id": "763:2504",
            "width": 1080,
            "height": 1350,
            "background_color": "#000000"
        },
        "layers": {
            "base_image": {
                "node_id": "765:2557",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 }
            },
            "vector_shape": {
                "node_id": "765:2509",
                "position": { "x": 0, "y": 711 },
                "dimensions": { "width": 1080, "height": 639 }
            },
            "logo": {
                "node_id": "765:2533",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "765:2553",
                "position": { "x": 224, "y": 906 },
                "dimensions": { "width": 796, "height": 217 },
                "color": "#F5F6FC"
            },
            "subtitle": {
                "node_id": "765:2554",
                "position": { "x": 224, "y": 1153 },
                "dimensions": { "width": 796, "height": 96 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2616",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "subtitle", "image_url"]
    },

    // lifestyle_2 - UNIQUE: Quote template with speaker attribution (no headline/subtitle)
    // Light background with dark text, decorative quote marks and divider lines
    "lifestyle_2": {
        "name": "Lifestyle Carousel - 2",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "speaker_quote",
        "frame": {
            "node_id": "781:2739",
            "width": 1080,
            "height": 1350,
            "background_color": "#F5F6FC"
        },
        "layers": {
            "opening_quote": {
                "node_id": "781:2767",
                "position": { "x": 60, "y": 269 },
                "dimensions": { "width": 98, "height": 70 }
            },
            "top_line": {
                "node_id": "781:2766",
                "position": { "x": 60, "y": 375 },
                "dimensions": { "width": 796, "height": 6 }
            },
            "quote_text": {
                "node_id": "781:2762",
                "position": { "x": 60, "y": 378 },
                "dimensions": { "width": 796, "height": 527 },
                "color": "#12122E"
            },
            "bottom_line": {
                "node_id": "781:2764",
                "position": { "x": 60, "y": 961 },
                "dimensions": { "width": 796, "height": 6 }
            },
            "speaker_name": {
                "node_id": "781:2763",
                "position": { "x": 60, "y": 994 },
                "dimensions": { "width": 798, "height": 43 },
                "color": "#12122E"
            },
            "speaker_title": {
                "node_id": "781:2765",
                "position": { "x": 60, "y": 1037 },
                "dimensions": { "width": 798, "height": 43 },
                "color": "#12122E"
            },
            "closing_quote": {
                "node_id": "781:2740",
                "position": { "x": 758, "y": 994 },
                "dimensions": { "width": 98, "height": 70 }
            },
            "logo": {
                "node_id": "781:2772",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            }
        },
        "inputs_required": ["quote_text", "speaker_name", "speaker_title", "logo_url"]
    },

    // =========================================================================
    // TIMELINE TEMPLATES
    // =========================================================================

    "timeline_1": {
        "name": "Timeline Carousel - 1",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "timeline_intro",
        "frame": {
            "node_id": "788:3134",
            "width": 1080,
            "height": 1350,
            "background_color": "#0D5257"
        },
        "layers": {
            "base_image": {
                "node_id": "788:3174",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 },
                "notes": "Full frame image, solid color overlay covers top portion"
            },
            "background_overlay": {
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 675 },
                "notes": "Solid color rectangle to mask top portion of image"
            },
            "line": {
                "node_id": "788:3163",
                "position": { "x": 60, "y": 516 },
                "dimensions": { "width": 796, "height": 6 }
            },
            "cta_group": {
                "node_id": "788:3172",
                "position": { "x": 60, "y": 546 },
                "dimensions": { "width": 350, "height": 48 }
            },
            "text_box": {
                "node_id": "788:3158",
                "position": { "x": 60, "y": 247 },
                "dimensions": { "width": 632, "height": 222 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "788:3159",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            },
            "logo": {
                "node_id": "788:3138",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            }
        },
        "inputs_required": ["headline", "image_url"]
    },

    // Timeline Carousel - 2 (timeline slide with date label, image at TOP)
    "timeline_2": {
        "name": "Timeline Carousel - 2",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "timeline_slide",
        "frame": {
            "node_id": "788:3180",
            "width": 1080,
            "height": 1350,
            "background_color": "#0D5257"
        },
        "layers": {
            "base_image": {
                "node_id": "788:3181",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 },
                "notes": "Full frame image, solid color overlay covers bottom portion"
            },
            "background_overlay": {
                "position": { "x": 0, "y": 719 },
                "dimensions": { "width": 1080, "height": 631 },
                "notes": "Solid color rectangle to mask bottom portion of image"
            },
            "line": {
                "node_id": "788:3208",
                "position": { "x": 95, "y": 717 },
                "dimensions": { "width": 985, "height": 16 }
            },
            "ellipse": {
                "node_id": "788:3210",
                "position": { "x": 60, "y": 691 },
                "dimensions": { "width": 57, "height": 57 }
            },
            "date_label": {
                "node_id": "788:3212",
                "position": { "x": 70, "y": 837 },
                "dimensions": { "width": 400, "height": 48 },
                "color": "#F5F6FC",
                "background_color": "#FF3C51",
                "box_position": { "x": 60, "y": 831 },
                "box_dimensions": { "width": 218, "height": 60 }
            },
            "text_box": {
                "node_id": "788:3201",
                "position": { "x": 60, "y": 929 },
                "dimensions": { "width": 960, "height": 172 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "788:3202",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            },
            "logo": {
                "node_id": "788:3182",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            }
        },
        "inputs_required": ["headline", "date", "image_url"]
    },

    // Timeline Carousel - 3 (timeline slide with date label, image at TOP)
    "timeline_3": {
        "name": "Timeline Carousel - 3",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "timeline_slide",
        "frame": {
            "node_id": "788:3276",
            "width": 1080,
            "height": 1350,
            "background_color": "#0D5257"
        },
        "layers": {
            "base_image": {
                "node_id": "788:3279",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 },
                "notes": "Full frame image, solid color overlay covers bottom portion"
            },
            "background_overlay": {
                "position": { "x": 0, "y": 719 },
                "dimensions": { "width": 1080, "height": 631 },
                "notes": "Solid color rectangle to mask bottom portion of image"
            },
            "line": {
                "node_id": "788:3301",
                "position": { "x": 0, "y": 717 },
                "dimensions": { "width": 1080, "height": 16 }
            },
            "ellipse": {
                "node_id": "788:3305",
                "position": { "x": 60, "y": 691 },
                "dimensions": { "width": 57, "height": 57 }
            },
            "date_label": {
                "node_id": "788:3304",
                "position": { "x": 70, "y": 837 },
                "dimensions": { "width": 400, "height": 48 },
                "color": "#F5F6FC",
                "background_color": "#FF3C51",
                "box_position": { "x": 60, "y": 831 },
                "box_dimensions": { "width": 227, "height": 60 }
            },
            "text_box": {
                "node_id": "788:3299",
                "position": { "x": 60, "y": 929 },
                "dimensions": { "width": 960, "height": 172 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "788:3300",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            },
            "logo": {
                "node_id": "788:3280",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            }
        },
        "inputs_required": ["headline", "date", "image_url"]
    },

    // Timeline Carousel - 4 (timeline slide with date label, image at TOP)
    "timeline_4": {
        "name": "Timeline Carousel - 4",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "timeline_slide",
        "frame": {
            "node_id": "790:3336",
            "width": 1080,
            "height": 1350,
            "background_color": "#0D5257"
        },
        "layers": {
            "base_image": {
                "node_id": "790:3339",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 },
                "notes": "Full frame image, solid color overlay covers bottom portion"
            },
            "background_overlay": {
                "position": { "x": 0, "y": 719 },
                "dimensions": { "width": 1080, "height": 631 },
                "notes": "Solid color rectangle to mask bottom portion of image"
            },
            "line": {
                "node_id": "790:3361",
                "position": { "x": 0, "y": 717 },
                "dimensions": { "width": 1080, "height": 16 }
            },
            "ellipse": {
                "node_id": "790:3364",
                "position": { "x": 60, "y": 691 },
                "dimensions": { "width": 57, "height": 57 }
            },
            "date_label": {
                "node_id": "790:3363",
                "position": { "x": 70, "y": 837 },
                "dimensions": { "width": 400, "height": 48 },
                "color": "#F5F6FC",
                "background_color": "#FF3C51",
                "box_position": { "x": 60, "y": 831 },
                "box_dimensions": { "width": 224, "height": 60 }
            },
            "text_box": {
                "node_id": "790:3359",
                "position": { "x": 60, "y": 929 },
                "dimensions": { "width": 960, "height": 172 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "790:3360",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            },
            "logo": {
                "node_id": "790:3340",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            }
        },
        "inputs_required": ["headline", "date", "image_url"]
    },

    "circle_shape_2": {
        "name": "Carousel Circle Shape - 2",
        "has_base_image": true,
        "has_circular_mask": true,
        "workflow_type": "explainer_circular",
        "frame": {
            "node_id": "796:2507",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122E"
        },
        "layers": {
            "logo": {
                "node_id": "796:2510",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "base_image": {
                "position": { "x": 247, "y": -194 },
                "dimensions": { "width": 1086, "height": 1086 }
            },
            "circle_mask": {
                "node_id": "796:2529",
                "position": { "x": 247, "y": -194 },
                "dimensions": { "width": 1086, "height": 1086 },
                "mask_file": "circle_mask_white.png",
                "mask_type": "luminance"
            },
            "headline": {
                "node_id": "796:2530",
                "position": { "x": 60, "y": 915 },
                "dimensions": { "width": 960, "height": 72 },
                "color": "#F5F6FC"
            },
            "body_text": {
                "node_id": "796:2531",
                "position": { "x": 60, "y": 1017 },
                "dimensions": { "width": 960, "height": 252 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "798:2646",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "body_text", "image_url"]
    },

    "circle_shape_3": {
        "name": "Carousel Circle Shape - 3",
        "has_base_image": true,
        "has_circular_mask": true,
        "needs_mask_resize": true,
        "workflow_type": "explainer_circular",
        "frame": {
            "node_id": "796:2538",
            "width": 1080,
            "height": 1350,
            "background_color": "#FF3C51"
        },
        "layers": {
            "logo": {
                "node_id": "796:2539",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "base_image": {
                "position": { "x": 375, "y": 623 },
                "dimensions": { "width": 909, "height": 909 }
            },
            "circle_mask": {
                "node_id": "796:2559",
                "position": { "x": 375, "y": 623 },
                "dimensions": { "width": 909, "height": 909 },
                "mask_file": "circle_mask_white.png",
                "mask_type": "luminance"
            },
            "headline": {
                "node_id": "796:2561",
                "position": { "x": 60, "y": 206 },
                "dimensions": { "width": 960, "height": 72 },
                "color": "#F5F6FC"
            },
            "body_text": {
                "node_id": "796:2562",
                "position": { "x": 60, "y": 308 },
                "dimensions": { "width": 960, "height": 252 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "798:2642",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "body_text", "image_url"]
    },

    "circle_shape_4": {
        "name": "Carousel Circle Shape - 4",
        "has_base_image": false,
        "has_circular_mask": false,
        "workflow_type": "text_only_dynamic",
        "frame": {
            "node_id": "798:2528",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122E"
        },
        "layers": {
            "logo": {
                "node_id": "798:2532",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "red_line": {
                "node_id": "798:2600",
                "position": { "x": 224, "y": 270 },
                "dimensions": { "width": 632, "height": 6 }
            },
            "headline": {
                "node_id": "798:2552",
                "position": { "x": 224, "y": 300 },
                "dimensions": { "width": 798, "height": 65 },
                "color": "#F5F6FC"
            },
            "body_text": {
                "node_id": "798:2551",
                "position": { "x": 224, "y": 395 },
                "dimensions": { "width": 632, "height": 684 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "body_text", "logo_url"]
    },

    "weather_color_overlay": {
        "name": "Weather Update - Color Overlay",
        "has_base_image": false,
        "workflow_type": "weather_overlay",
        "frame": {
            "node_id": "768:2721",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122E"
        },
        "layers": {
            "logo": {
                "node_id": "768:2725",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "background_layer": {
                "node_id": "768:2748",
                "position": { "x": -915, "y": -400 },
                "dimensions": { "width": 2525, "height": 1825 }
            },
            "banner": {
                "node_id": "768:2764",
                "text_node_id": "768:2765",
                "position": { "x": 224, "y": 472 },
                "dimensions": { "width": 632, "height": 60 },
                "color": "#F5F6FC",
                "background_color": "#FF3C51"
            },
            "text_box": {
                "node_id": "768:2745",
                "position": { "x": 224, "y": 562 },
                "dimensions": { "width": 632, "height": 315 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2612",
                "position": { "x": 27, "y": 1310 },
                "dimensions": { "width": 500, "height": 20 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "banner", "logo_url"]
    },

    // Instagram Post - 9: News headline style with background image and gradient overlay
    // RED headline (Saira SemiCondensed Bold 75px), WHITE subtitle (Montserrat SemiBold 45px)
    "instagram_post_9": {
        "name": "Instagram Post - 9",
        "has_base_image": true,
        "apply_grayscale": false,
        "workflow_type": "image_with_gradient",
        "frame": {
            "node_id": "768:2856",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122E"
        },
        "layers": {
            "base_image": {
                "node_id": "768:2891",
                "position": { "x": 0, "y": 0 },
                "dimensions": { "width": 1080, "height": 1350 },
                "notes": "Full frame image (1080x1350), gradient overlay on top"
            },
            "gradient_overlay": {
                "node_id": "813:2720",
                "position": { "x": 0, "y": 0 }
            },
            "logo": {
                "node_id": "768:2862",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "768:2893",
                "position": { "x": 60, "y": 232 },
                "dimensions": { "width": 632, "height": 89 },
                "color": "#FF3C51"
            },
            "subtitle": {
                "node_id": "768:2894",
                "position": { "x": 60, "y": 351 },
                "dimensions": { "width": 796, "height": 72 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "781:2606",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "subtitle", "image_url"]
    },

    // instagram_post_12 - Text-only explainer style with divider line
    // Navy blue background with RED headline and WHITE body text
    "instagram_post_12": {
        "name": "Instagram Post - 12",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "quote_text_only",
        "frame": {
            "node_id": "813:2725",
            "width": 1080,
            "height": 1350,
            "background_color": "#12122E"
        },
        "layers": {
            "logo": {
                "node_id": "813:2728",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "divider_line": {
                "node_id": "813:2750",
                "position": { "x": 60, "y": 409 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "text_box": {
                "node_id": "813:2747",
                "position": { "x": 60, "y": 465 },
                "dimensions": { "width": 960, "height": 89 },
                "color": "#FF3C51"
            },
            "subtitle": {
                "node_id": "813:2748",
                "position": { "x": 60, "y": 584 },
                "dimensions": { "width": 796, "height": 301 },
                "color": "#F5F6FC"
            },
            "credit": {
                "node_id": "813:2749",
                "position": { "x": 27, "y": 1310 },
                "color": "#F5F6FC"
            }
        },
        "inputs_required": ["headline", "subtitle", "logo_url"]
    },

    // ============================================================================
    // END SLIDE TEMPLATES (end_slide_1 through end_slide_4)
    // Fully static — text and logo are hardcoded in buildEndSlideWorkflow()
    // ============================================================================

    "end_slide_1": {
        "name": "End Slide - Style 1",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "end_slide",
        "frame": {
            "node_id": "781:2792",
            "width": 1080,
            "height": 1350,
            "background_color": "#0a0a1f"
        },
        "layers": {
            "logo": {
                "node_id": "781:2796",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "781:2815",
                "position": { "x": 60, "y": 378 },
                "dimensions": { "width": 632, "height": 94 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "781:2881",
                "position": { "x": 60, "y": 522 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "cta_text": {
                "node_id": "781:2816",
                "position": { "x": 60, "y": 572 },
                "dimensions": { "width": 632, "height": 257 },
                "color": "#F5F6FC"
            },
            "arrow": {
                "node_id": "781:2849",
                "position": { "x": 642, "y": 378 },
                "dimensions": { "width": 85, "height": 85 }
            },
            "app_cta": {
                "node_id": "781:2984",
                "position": { "x": 60, "y": 848 },
                "dimensions": { "width": 400, "height": 123 }
            },
            "app_cta_text": {
                "node_id": "781:2983",
                "position": { "x": 30, "y": 31.5 },
                "dimensions": { "width": 257, "height": 60 },
                "color": "#FFFFFF"
            },
            "app_icon": {
                "position": { "x": 297, "y": 25 },
                "dimensions": { "width": 73, "height": 73 }
            }
        },
        "inputs_required": []
    },

    "end_slide_2": {
        "name": "End Slide - Style 2",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "end_slide",
        "frame": {
            "node_id": "790:3411",
            "width": 1080,
            "height": 1350,
            "background_color": "#0a0a1f"
        },
        "layers": {
            "logo": {
                "node_id": "790:3412",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "790:3431",
                "position": { "x": 60, "y": 378 },
                "dimensions": { "width": 632, "height": 94 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "790:3435",
                "position": { "x": 60, "y": 522 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "cta_text": {
                "node_id": "790:3432",
                "position": { "x": 60, "y": 572 },
                "dimensions": { "width": 632, "height": 257 },
                "color": "#F5F6FC"
            },
            "arrow": {
                "node_id": "790:3433",
                "position": { "x": 642, "y": 378 },
                "dimensions": { "width": 85, "height": 85 }
            },
            "app_cta": {
                "node_id": "790:3436",
                "position": { "x": 60, "y": 848 },
                "dimensions": { "width": 400, "height": 123 }
            },
            "app_cta_text": {
                "node_id": "790:3437",
                "position": { "x": 30, "y": 31.5 },
                "dimensions": { "width": 257, "height": 60 },
                "color": "#FFFFFF"
            },
            "app_icon": {
                "position": { "x": 297, "y": 25 },
                "dimensions": { "width": 73, "height": 73 }
            }
        },
        "inputs_required": []
    },

    "end_slide_3": {
        "name": "End Slide - Style 3",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "end_slide",
        "frame": {
            "node_id": "798:2554",
            "width": 1080,
            "height": 1350,
            "background_color": "#0a0a1f"
        },
        "layers": {
            "logo": {
                "node_id": "798:2555",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "798:2574",
                "position": { "x": 60, "y": 378 },
                "dimensions": { "width": 632, "height": 94 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "798:2578",
                "position": { "x": 60, "y": 522 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "cta_text": {
                "node_id": "798:2575",
                "position": { "x": 60, "y": 572 },
                "dimensions": { "width": 632, "height": 257 },
                "color": "#F5F6FC"
            },
            "arrow": {
                "node_id": "798:2576",
                "position": { "x": 642, "y": 378 },
                "dimensions": { "width": 85, "height": 85 }
            },
            "app_cta": {
                "node_id": "798:2579",
                "position": { "x": 60, "y": 848 },
                "dimensions": { "width": 400, "height": 123 }
            },
            "app_cta_text": {
                "node_id": "798:2580",
                "position": { "x": 30, "y": 31.5 },
                "dimensions": { "width": 257, "height": 60 },
                "color": "#FFFFFF"
            },
            "app_icon": {
                "position": { "x": 297, "y": 25 },
                "dimensions": { "width": 73, "height": 73 }
            }
        },
        "inputs_required": []
    },

    "end_slide_4": {
        "name": "End Slide - Style 4",
        "has_base_image": false,
        "apply_grayscale": false,
        "workflow_type": "end_slide",
        "frame": {
            "node_id": "790:3457",
            "width": 1080,
            "height": 1350,
            "background_color": "#0a0a1f"
        },
        "layers": {
            "logo": {
                "node_id": "790:3458",
                "position": { "x": 60, "y": 69 },
                "dimensions": { "width": 140, "height": 99 }
            },
            "text_box": {
                "node_id": "790:3477",
                "position": { "x": 60, "y": 378 },
                "dimensions": { "width": 632, "height": 94 },
                "color": "#F5F6FC"
            },
            "divider_line": {
                "node_id": "790:3481",
                "position": { "x": 60, "y": 522 },
                "dimensions": { "width": 796, "height": 3 }
            },
            "cta_text": {
                "node_id": "790:3478",
                "position": { "x": 60, "y": 572 },
                "dimensions": { "width": 632, "height": 257 },
                "color": "#F5F6FC"
            },
            "arrow": {
                "node_id": "790:3479",
                "position": { "x": 642, "y": 378 },
                "dimensions": { "width": 85, "height": 85 }
            },
            "app_cta": {
                "node_id": "790:3482",
                "position": { "x": 60, "y": 848 },
                "dimensions": { "width": 400, "height": 123 }
            },
            "app_cta_text": {
                "node_id": "790:3483",
                "position": { "x": 30, "y": 31.5 },
                "dimensions": { "width": 257, "height": 60 },
                "color": "#FFFFFF"
            },
            "app_icon": {
                "position": { "x": 297, "y": 25 },
                "dimensions": { "width": 73, "height": 73 }
            }
        },
        "inputs_required": []
    }
};

// ============================================================================
// FONT INFO - Extracted from Figma, keyed by node_id
// Maps each text layer's node_id to its font family, weight, and size
// ============================================================================

const FONT_INFO = {
    "790:3478": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "798:2646": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "788:3201": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "796:2503": { "family": "Montserrat", "weight": 600, "size": 45.0, "lh": 54.0 },
    "765:2554": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "781:2712": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "781:2612": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2602": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2908": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "790:3359": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "798:2552": { "family": "Saira SemiCondensed", "weight": 700, "size": 65.0, "lh": 65.0 },
    "788:3160": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "790:3477": { "family": "Montserrat", "weight": 600, "size": 40.0, "lh": 48.0 },
    "781:2614": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "788:3159": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2713": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "768:2974": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "781:2600": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2606": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "798:2640": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "813:2748": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "768:2622": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "798:2639": { "family": "Saira SemiCondensed", "weight": 700, "size": 60.0, "lh": 60.0 },
    "768:2659": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "798:2574": { "family": "Montserrat", "weight": 600, "size": 40.0, "lh": 48.0 },
    "768:2706": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "781:2604": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "813:2747": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "796:2561": { "family": "Saira SemiCondensed", "weight": 700, "size": 60.0, "lh": 60.0 },
    "796:2531": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "788:3300": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2765": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "798:2575": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "781:2905": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "788:3212": { "family": "Montserrat", "weight": 700, "size": 40.0, "lh": 48.0 },
    "768:2893": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "781:2525": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "796:2530": { "family": "Saira SemiCondensed", "weight": 700, "size": 60.0, "lh": 60.0 },
    "781:2763": { "family": "Montserrat", "weight": 700, "size": 36.0, "lh": 43.2 },
    "798:2642": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "798:2648": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2596": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "790:3360": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2732": { "family": "Saira SemiCondensed", "weight": 500, "size": 60.0, "lh": 60.0 },
    "781:2616": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2816": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "790:3363": { "family": "Montserrat", "weight": 700, "size": 40.0, "lh": 48.0 },
    "781:2970": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2640": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "768:2972": { "family": "Saira SemiCondensed", "weight": 700, "size": 65.0, "lh": 65.0 },
    "768:2894": { "family": "Montserrat", "weight": 600, "size": 45.0, "lh": 54.0 },
    "798:2635": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "813:2749": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2815": { "family": "Montserrat", "weight": 600, "size": 40.0, "lh": 48.0 },
    "781:2967": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "788:3202": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "790:3432": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "768:2841": { "family": "Saira SemiCondensed", "weight": 800, "size": 100.0, "lh": 100.0 },
    "781:2548": { "family": "Montserrat", "weight": 600, "size": 40.0, "lh": 48.0 },
    "768:2850": { "family": "Saira SemiCondensed", "weight": 800, "size": 145.0, "lh": 174.0 },
    "790:3431": { "family": "Montserrat", "weight": 600, "size": 40.0, "lh": 48.0 },
    "796:2562": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "781:2762": { "family": "Saira SemiCondensed", "weight": 500, "size": 60.0, "lh": 60.0 },
    "862:27": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 },
    "781:2588": { "family": "Saira SemiCondensed", "weight": 700, "size": 65.0, "lh": 65.0 },
    "768:3014": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "798:2551": { "family": "Montserrat", "weight": 500, "size": 30.0, "lh": 36.0 },
    "788:3304": { "family": "Montserrat", "weight": 700, "size": 40.0, "lh": 48.0 },
    "768:2840": { "family": "Montserrat", "weight": 600, "size": 45.0, "lh": 54.0 },
    "788:3299": { "family": "Montserrat", "weight": 500, "size": 36.0, "lh": 43.2 },
    "765:2553": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "862:24": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "768:2745": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "788:3158": { "family": "Saira SemiCondensed", "weight": 700, "size": 75.0, "lh": 75.0 },
    "781:2641": { "family": "Montserrat", "weight": 500, "size": 15.0, "lh": 18.0 }
};

// ============================================================================
// FONT PATH MAPPING - Maps font family + weight to local file path
// ============================================================================

function getFontPath(family, weight) {
    const fontsFolder = CONFIG.fonts_folder;

    if (family === "Saira SemiCondensed") {
        switch (weight) {
            case 800: return `${fontsFolder}/SairaSemiCondensed-ExtraBold.ttf`;
            case 700: return `${fontsFolder}/SairaSemiCondensed-Bold.ttf`;
            case 600: return `${fontsFolder}/SairaSemiCondensed-SemiBold.ttf`;
            case 500: return `${fontsFolder}/SairaSemiCondensed-Medium.ttf`;
            default: return `${fontsFolder}/SairaSemiCondensed-Regular.ttf`;
        }
    } else if (family === "Montserrat") {
        switch (weight) {
            case 800: return `${fontsFolder}/Montserrat-ExtraBold.ttf`;
            case 700: return `${fontsFolder}/Montserrat-Bold.ttf`;
            case 600: return `${fontsFolder}/Montserrat-SemiBold.ttf`;
            case 500: return `${fontsFolder}/Montserrat-Medium.ttf`;
            default: return `${fontsFolder}/Montserrat-Regular.ttf`;
        }
    }
    // Default fallback
    return `${fontsFolder}/Montserrat-Regular.ttf`;
}

// ============================================================================
// DEFAULT FONTS - Fallback when node_id is not in FONT_INFO
// ============================================================================

const DEFAULT_FONTS = {
    headline: { local_path: "/home/comfyui/ComfyUI/fonts/SairaSemiCondensed-Bold.ttf", size: 60 },
    text_box: { local_path: "/home/comfyui/ComfyUI/fonts/SairaSemiCondensed-Bold.ttf", size: 60 },
    subtitle: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-SemiBold.ttf", size: 40 },
    credit: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Medium.ttf", size: 15 },
    date_label: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Bold.ttf", size: 40 },
    quote_text: { local_path: "/home/comfyui/ComfyUI/fonts/SairaSemiCondensed-Medium.ttf", size: 60 },
    speaker_name: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Medium.ttf", size: 36 },
    speaker_title: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Medium.ttf", size: 30 },
    body_text: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Medium.ttf", size: 30 },
    cta_text: { local_path: "/home/comfyui/ComfyUI/fonts/SairaSemiCondensed-Bold.ttf", size: 75 },
    app_cta_text: { local_path: "/home/comfyui/ComfyUI/fonts/Montserrat-Bold.ttf", size: 24 },
    banner: { local_path: "/home/comfyui/ComfyUI/fonts/SairaSemiCondensed-Bold.ttf", size: 36 }
};

// Helper function to get font info - looks up by node_id first, then falls back to defaults
function getFont(layer, layerName) {
    // If layer has explicit font definition, use it
    if (layer && layer.font) {
        return layer.font;
    }

    // Try to look up font by node_id from FONT_INFO
    if (layer && layer.node_id && FONT_INFO[layer.node_id]) {
        const fontInfo = FONT_INFO[layer.node_id];
        return {
            local_path: getFontPath(fontInfo.family, fontInfo.weight),
            size: fontInfo.size,
            line_height_px: fontInfo.lh || 0
        };
    }

    // Fall back to layer-type defaults
    return DEFAULT_FONTS[layerName] || DEFAULT_FONTS.text_box;
}

// ============================================================================
// WORKFLOW BUILDER
// ============================================================================

function buildWorkflow(templateId, inputs) {
    const template = TEMPLATES[templateId];

    if (!template) {
        throw new Error(`Unknown template: ${templateId}. Available: ${Object.keys(TEMPLATES).join(', ')}`);
    }

    // Validate required inputs with helpful error messages
    for (const required of template.inputs_required) {
        if (!inputs[required]) {
            // Special handling for image_url - suggest text-only alternatives
            if (required === 'image_url') {
                throw new Error(`Template "${templateId}" requires an image_url but none was provided. Use a text-only template instead: ${TEXT_ONLY_TEMPLATES.join(', ')}`);
            }
            throw new Error(`Missing required input: ${required}`);
        }
    }

    const workflow = { prompt: {} };

    // Route to appropriate workflow builder based on template type
    if (template.workflow_type === "masked_image") {
        return buildMaskedImageWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "image_with_gradient") {
        return buildImageWithGradientWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "speaker_quote") {
        return buildSpeakerQuoteWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "image_with_shape") {
        return buildImageWithShapeWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "quote_text_only") {
        return buildQuoteTextOnlyWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "component_based") {
        return buildComponentBasedWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "timeline_intro") {
        return buildTimelineIntroWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "timeline_slide") {
        return buildTimelineSlideWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "explainer_circular") {
        return buildCircularMaskWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "text_only_dynamic") {
        return buildTextOnlyDynamicWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "weather_overlay") {
        return buildWeatherOverlayWorkflow(workflow, template, inputs);
    } else if (template.workflow_type === "end_slide") {
        return buildEndSlideWorkflow(workflow, template, inputs);
    } else if (template.has_base_image) {
        return buildImageBasedWorkflow(workflow, template, inputs);
    } else {
        return buildTextOnlyWorkflow(workflow, template, inputs);
    }
}

// ============================================================================
// TEXT-ONLY WORKFLOW (breaking_news_text pattern)
// ============================================================================

function buildTextOnlyWorkflow(workflow, template, inputs) {
    // 1. Load parent frame from Figma (contains all static design elements)
    workflow.prompt["parent_frame"] = {
        inputs: {
            image: getFigmaLayerFilename(template.frame.node_id)
        },
        class_type: "LoadImageWithAlpha"
    };

    // 2. Render headline text as image (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    // 4. Composite headline onto parent frame
    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: ["parent_frame", 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };

    let lastNode = "comp_headline";

    // 4. Add credit text if template has credit layer and input provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 6. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    // 7. Composite logo
    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };

    // Output nodes
    addOutputNodes(workflow, "comp_logo", inputs.template_id);

    return workflow;
}

// ============================================================================
// MASKED IMAGE WORKFLOW (breaking_news_shape pattern)
//
// LIMITATION: Dynamic image replacement NOT supported for clip-path templates.
// Reason: ComfyUI's ImageCompositeMasked requires x,y >= 0, but this template's
// clip-path positions the image at x=-232, y=-5 (extending beyond frame edges).
//
// Current behavior: Loads full frame from Figma (uses placeholder image).
// Dynamic elements: headline text, credit text, logo (all work correctly).
//
// Future fix options:
// 1. Create custom ComfyUI node that supports negative coordinates
// 2. Pre-pad the canvas to convert negative offsets to positive
// 3. Modify Figma design to use non-negative image positioning
// ============================================================================

function buildMaskedImageWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // Build from scratch to avoid text overlap from parent frame
    // Dynamic image NOT supported - uses static Figma clip-path image

    // 1. Create dark background with EmptyImage
    const bgColor = template.frame.background_color || "#0a0a1f";
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(bgColor),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load clip_path_group from Figma (contains masked placeholder image)
    // This is loaded separately to avoid including text layers from parent frame
    if (template.layers.clippath) {
        workflow.prompt["clip_path_image"] = {
            inputs: {
                image: getFigmaLayerFilename("781:2942")
            },
            class_type: "LoadImageWithAlpha"
        };

        // Composite at (0,0) - the exported PNG contains the masked image
        workflow.prompt["comp_clip_path"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["clip_path_image", 0],
                image_x: 0,
                image_y: 0,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_clip_path";
    }

    // 3. Load banner frame from Figma
    if (template.layers.banner_frame) {
        workflow.prompt["banner_image"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.banner_frame.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_banner"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["banner_image", 0],
                image_x: template.layers.banner_frame.position.x,
                image_y: template.layers.banner_frame.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_banner";
    }

    // 4. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 5. Add credit text if provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 6. Load and composite logo
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// COMPONENT-BASED WORKFLOW (deprecated - use masked_image instead)
// Loads individual Figma components instead of full frame to avoid text overlap
// ============================================================================

function buildComponentBasedWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create solid background using EmptyImage node
    const bgColor = template.frame.background_color || "#0a0a1f";
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(bgColor),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load clip path group (masked image) from Figma
    if (template.layers.clip_path_group) {
        workflow.prompt["clip_path"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.clip_path_group.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_clip_path"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["clip_path", 0],
                image_x: template.layers.clip_path_group.position.x,
                image_y: template.layers.clip_path_group.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_clip_path";
    }

    // 3. Load banner frame from Figma
    if (template.layers.banner_frame) {
        workflow.prompt["banner_image"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.banner_frame.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_banner"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["banner_image", 0],
                image_x: template.layers.banner_frame.position.x,
                image_y: template.layers.banner_frame.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_banner";
    }

    // 4. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 5. Add credit text if provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 6. Load and composite logo
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// IMAGE-BASED WORKFLOW (breaking_news_sad pattern)
// ============================================================================

function buildImageBasedWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Load base image from URL
    workflow.prompt["base_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.frame.width,
            target_height: template.frame.height
        },
        class_type: "HTTPImageLoader"
    };
    lastNode = "base_image";

    // 2. Apply grayscale if needed (for "sad" templates)
    if (template.apply_grayscale) {
        workflow.prompt["grayscale_image"] = {
            inputs: {
                image: ["base_image", 0],
                H: 0,
                S: -255,
                V: 0
            },
            class_type: "LayerColor: HSV"
        };
        lastNode = "grayscale_image";
    }

    // 3. Load gradient overlay from Figma
    if (template.layers.rectangle) {
        workflow.prompt["gradient_overlay"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.rectangle.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_gradient"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["gradient_overlay", 0],
                image_x: template.layers.rectangle.position.x,
                image_y: template.layers.rectangle.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_gradient";
    }

    // 4. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 5. Add credit text if provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 6. Load banner from Figma
    if (template.layers.banner_frame) {
        workflow.prompt["banner_image"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.banner_frame.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_banner"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["banner_image", 0],
                image_x: template.layers.banner_frame.position.x,
                image_y: template.layers.banner_frame.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_banner";
    }

    // 7. Load and composite logo (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// IMAGE WITH GRADIENT WORKFLOW (news_carousel_1 pattern)
// Simplified: user image (1080x1350) is loaded directly as the base canvas
// ============================================================================

function buildImageWithGradientWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Load user's image directly at frame dimensions (1080x1350)
    // This becomes the base canvas - no EmptyImage background needed
    workflow.prompt["user_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.frame.width,
            target_height: template.frame.height
        },
        class_type: "HTTPImageLoader"
    };
    lastNode = "user_image";

    // 2. Load gradient overlay from Figma and composite on top
    if (template.layers.gradient_overlay) {
        workflow.prompt["gradient_overlay"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.gradient_overlay.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_gradient"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["gradient_overlay", 0],
                image_x: template.layers.gradient_overlay.position.x,
                image_y: template.layers.gradient_overlay.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_gradient";
    }

    // 3. Load logo from URL (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // 4. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 5. Load divider line from Figma (if present)
    if (template.layers.divider_line) {
        workflow.prompt["divider_image"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.divider_line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_divider"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["divider_image", 0],
                image_x: template.layers.divider_line.position.x,
                image_y: template.layers.divider_line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_divider";
    }

    // 6. Get subtitle text properties and render (if present)
    if (template.layers.subtitle && inputs.subtitle) {
        workflow.prompt["subtitle_image"] = {
            inputs: {
                text: inputs.subtitle,
                font_path: getFont(template.layers.subtitle, 'subtitle').local_path,
                font_size: getFont(template.layers.subtitle, 'subtitle').size,
                max_width: template.layers.subtitle.dimensions.width,
                text_color: template.layers.subtitle.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.subtitle, 'subtitle').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_subtitle"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["subtitle_image", 0],
                image_x: template.layers.subtitle.position.x,
                image_y: template.layers.subtitle.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_subtitle";
    }

    // 7. Get credit text properties and render (if present)
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// IMAGE WITH SHAPE WORKFLOW (lifestyle_1 pattern)
// Simplified: user image (1080x1350) is loaded directly as the base canvas
// ============================================================================

function buildImageWithShapeWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Load user's image directly at frame dimensions (1080x1350)
    // This becomes the base canvas - no EmptyImage background needed
    workflow.prompt["user_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.frame.width,
            target_height: template.frame.height
        },
        class_type: "HTTPImageLoader"
    };
    lastNode = "user_image";

    // 2. Load vector shape from Figma and composite on top
    if (template.layers.vector_shape) {
        workflow.prompt["vector_shape"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.vector_shape.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_vector"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["vector_shape", 0],
                image_x: template.layers.vector_shape.position.x,
                image_y: template.layers.vector_shape.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_vector";
    }

    // 3. Load logo from URL (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // 4. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 5. Get subtitle text properties and render
    if (template.layers.subtitle && inputs.subtitle) {
        workflow.prompt["subtitle_image"] = {
            inputs: {
                text: inputs.subtitle,
                font_path: getFont(template.layers.subtitle, 'subtitle').local_path,
                font_size: getFont(template.layers.subtitle, 'subtitle').size,
                max_width: template.layers.subtitle.dimensions.width,
                text_color: template.layers.subtitle.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.subtitle, 'subtitle').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_subtitle"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["subtitle_image", 0],
                image_x: template.layers.subtitle.position.x,
                image_y: template.layers.subtitle.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_subtitle";
    }

    // 6. Get credit text properties and render (if present)
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// QUOTE TEXT-ONLY WORKFLOW (news_carousel_4 pattern)
// Creates EmptyImage background and loads decorative elements separately
// to avoid text overlap from loading full Figma frame
// ============================================================================

function buildQuoteTextOnlyWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create background with EmptyImage (using frame background color)
    const bgColor = template.frame.background_color || "#12122e";
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(bgColor),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load quote marks from Figma (decorative element)
    if (template.layers.quote_marks) {
        workflow.prompt["quote_marks"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.quote_marks.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_quote_marks"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["quote_marks", 0],
                image_x: template.layers.quote_marks.position.x,
                image_y: template.layers.quote_marks.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_quote_marks";
    }

    // 3. Load divider line from Figma
    if (template.layers.divider_line) {
        workflow.prompt["divider_line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.divider_line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_divider"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["divider_line", 0],
                image_x: template.layers.divider_line.position.x,
                image_y: template.layers.divider_line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_divider";
    }

    // 4. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // 5. Render headline text (using template font info)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 6. Get subtitle text properties and render (if present)
    if (template.layers.subtitle && inputs.subtitle) {
        workflow.prompt["subtitle_image"] = {
            inputs: {
                text: inputs.subtitle,
                font_path: getFont(template.layers.subtitle, 'subtitle').local_path,
                font_size: getFont(template.layers.subtitle, 'subtitle').size,
                max_width: template.layers.subtitle.dimensions.width,
                text_color: template.layers.subtitle.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.subtitle, 'subtitle').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_subtitle"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["subtitle_image", 0],
                image_x: template.layers.subtitle.position.x,
                image_y: template.layers.subtitle.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_subtitle";
    }

    // 7. Add credit text if provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: 500,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// SPEAKER QUOTE WORKFLOW (lifestyle_2 pattern)
// Light background with quote text, speaker name/title, decorative quote marks
// Uses quote_text, speaker_name, speaker_title instead of headline/subtitle
// ============================================================================

function buildSpeakerQuoteWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create background with EmptyImage (light background)
    const bgColor = template.frame.background_color || "#F5F6FC";
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(bgColor),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load opening quote marks from Figma
    if (template.layers.opening_quote) {
        workflow.prompt["opening_quote"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.opening_quote.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_opening_quote"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["opening_quote", 0],
                image_x: template.layers.opening_quote.position.x,
                image_y: template.layers.opening_quote.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_opening_quote";
    }

    // 3. Load top line from Figma
    if (template.layers.top_line) {
        workflow.prompt["top_line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.top_line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_top_line"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["top_line", 0],
                image_x: template.layers.top_line.position.x,
                image_y: template.layers.top_line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_top_line";
    }

    // 4. Render quote text (using template font info directly)
    // Fixed 63px offset from text box top (matches Figma render bounds for this font/size)
    workflow.prompt["quote_image"] = {
        inputs: {
            text: inputs.quote_text,
            font_path: getFont(template.layers.quote_text, 'quote_text').local_path,
            font_size: getFont(template.layers.quote_text, 'quote_text').size,
            max_width: template.layers.quote_text.dimensions.width,
            text_color: template.layers.quote_text.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.quote_text, 'quote_text').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_quote"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["quote_image", 0],
            image_x: template.layers.quote_text.position.x,
            image_y: template.layers.quote_text.position.y + 63,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_quote";

    // 5. Load bottom line from Figma
    if (template.layers.bottom_line) {
        workflow.prompt["bottom_line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.bottom_line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_bottom_line"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["bottom_line", 0],
                image_x: template.layers.bottom_line.position.x,
                image_y: template.layers.bottom_line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_bottom_line";
    }

    // 6. Render speaker name (using template font info directly)
    workflow.prompt["speaker_name_image"] = {
        inputs: {
            text: inputs.speaker_name,
            font_path: getFont(template.layers.speaker_name, 'speaker_name').local_path,
            font_size: getFont(template.layers.speaker_name, 'speaker_name').size,
            max_width: template.layers.speaker_name.dimensions.width,
            text_color: template.layers.speaker_name.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.speaker_name, 'speaker_name').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_speaker_name"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["speaker_name_image", 0],
            image_x: template.layers.speaker_name.position.x,
            image_y: template.layers.speaker_name.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_speaker_name";

    // 7. Render speaker title (using template font info directly)
    workflow.prompt["speaker_title_image"] = {
        inputs: {
            text: inputs.speaker_title,
            font_path: getFont(template.layers.speaker_title, 'speaker_title').local_path,
            font_size: getFont(template.layers.speaker_title, 'speaker_title').size,
            max_width: template.layers.speaker_title.dimensions.width,
            text_color: template.layers.speaker_title.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.speaker_title, 'speaker_title').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_speaker_title"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["speaker_title_image", 0],
            image_x: template.layers.speaker_title.position.x,
            image_y: template.layers.speaker_title.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_speaker_title";

    // 8. Load closing quote marks from Figma
    if (template.layers.closing_quote) {
        workflow.prompt["closing_quote"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.closing_quote.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_closing_quote"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["closing_quote", 0],
                image_x: template.layers.closing_quote.position.x,
                image_y: template.layers.closing_quote.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_closing_quote";
    }

    // 9. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// TIMELINE INTRO WORKFLOW (timeline_1 pattern)
// Timeline slides with image at bottom half and CTA elements
// ============================================================================

function buildTimelineIntroWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Load user's image directly at frame dimensions (1080x1350)
    // This becomes the base canvas - consistent with other templates
    workflow.prompt["user_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.frame.width,
            target_height: template.frame.height
        },
        class_type: "HTTPImageLoader"
    };
    lastNode = "user_image";

    // 2. Create solid color overlay to mask top portion of image
    // This creates the "background" effect where only bottom portion shows the image
    workflow.prompt["background_overlay"] = {
        inputs: {
            width: template.layers.background_overlay.dimensions.width,
            height: template.layers.background_overlay.dimensions.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };

    workflow.prompt["comp_background_overlay"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["background_overlay", 0],
            image_x: template.layers.background_overlay.position.x,
            image_y: template.layers.background_overlay.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_background_overlay";

    // 3. Load line separator from Figma
    if (template.layers.line) {
        workflow.prompt["line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_line"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["line", 0],
                image_x: template.layers.line.position.x,
                image_y: template.layers.line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_line";
    }

    // 4. Load CTA group from Figma (if present)
    if (template.layers.cta_group) {
        workflow.prompt["cta_group"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.cta_group.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_cta"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["cta_group", 0],
                image_x: template.layers.cta_group.position.x,
                image_y: template.layers.cta_group.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_cta";
    }

    // 5. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 6. Add credit text if provided
    if (template.layers.credit && inputs.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: template.layers.credit.dimensions.width,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 7. Load logo from URL (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// TIMELINE SLIDE WORKFLOW (timeline_2/3/4 pattern)
// Timeline slides with image at TOP and date label box
// ============================================================================

function buildTimelineSlideWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Load user's image directly at frame dimensions (1080x1350)
    // This becomes the base canvas - consistent with other templates
    workflow.prompt["user_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.frame.width,
            target_height: template.frame.height
        },
        class_type: "HTTPImageLoader"
    };
    lastNode = "user_image";

    // 2. Create solid color overlay to mask bottom portion of image
    // This creates the "background" effect where only top portion shows the image
    workflow.prompt["background_overlay"] = {
        inputs: {
            width: template.layers.background_overlay.dimensions.width,
            height: template.layers.background_overlay.dimensions.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };

    workflow.prompt["comp_background_overlay"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["background_overlay", 0],
            image_x: template.layers.background_overlay.position.x,
            image_y: template.layers.background_overlay.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_background_overlay";

    // 3. Load line from Figma (red horizontal line)
    if (template.layers.line) {
        workflow.prompt["line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_line"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["line", 0],
                image_x: template.layers.line.position.x,
                image_y: template.layers.line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_line";
    }

    // 4. Load ellipse from Figma (red circle marker)
    if (template.layers.ellipse) {
        workflow.prompt["ellipse"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.ellipse.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_ellipse"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["ellipse", 0],
                image_x: template.layers.ellipse.position.x,
                image_y: template.layers.ellipse.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_ellipse";
    }

    // 5. Render dynamic date label (red background + text)
    if (template.layers.date_label && inputs.date) {
        // 5a. Create red rectangle background for date label
        workflow.prompt["date_box_bg"] = {
            inputs: {
                width: template.layers.date_label.box_dimensions.width,
                height: template.layers.date_label.box_dimensions.height,
                color: hexToInt(template.layers.date_label.background_color),
                batch_size: 1
            },
            class_type: "EmptyImage"
        };

        workflow.prompt["comp_date_box"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["date_box_bg", 0],
                image_x: template.layers.date_label.box_position.x,
                image_y: template.layers.date_label.box_position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_date_box";

        // 5b. Render date text (using template font info directly)
        workflow.prompt["date_image"] = {
            inputs: {
                text: inputs.date.toUpperCase(),
                font_path: getFont(template.layers.date_label, 'date_label').local_path,
                font_size: getFont(template.layers.date_label, 'date_label').size,
                max_width: template.layers.date_label.dimensions.width,
                text_color: template.layers.date_label.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.date_label, 'date_label').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_date_text"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["date_image", 0],
                image_x: template.layers.date_label.position.x,
                image_y: template.layers.date_label.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_date_text";
    }

    // 6. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 7. Get credit properties and render (if present)
    if (template.layers.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit || "",
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: template.layers.credit.dimensions.width,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 8. Load logo from URL (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// CIRCULAR MASK WORKFLOW (circle_shape_2, circle_shape_3 - explainer with circular masked image)
// circle_shape_2: mask at top (1086x1086), navy blue background
// circle_shape_3: mask at bottom-right (909x909), red background, needs_mask_resize=true
// ============================================================================

function buildCircularMaskWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create navy blue background with EmptyImage
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load DYNAMIC user image from URL (sized to fill circle area)
    workflow.prompt["base_image"] = {
        inputs: {
            url: inputs.image_url + "?t=" + Date.now(),
            resize_mode: "fill",
            target_width: template.layers.circle_mask.dimensions.width,
            target_height: template.layers.circle_mask.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    // 3. Load circle mask (white circle on black background)
    // IMPORTANT: Requires circle_mask_white.png in ComfyUI input/ folder
    workflow.prompt["circle_mask"] = {
        inputs: {
            image: template.layers.circle_mask.mask_file || "circle_mask_white.png"
        },
        class_type: "LoadImage"
    };

    // 3b. Resize mask if needed (e.g., circle_shape_3 needs 909x909 instead of 1086x1086)
    let maskNode = "circle_mask";
    if (template.needs_mask_resize) {
        workflow.prompt["circle_mask_resized"] = {
            inputs: {
                image: ["circle_mask", 0],
                upscale_method: "lanczos",
                width: template.layers.circle_mask.dimensions.width,
                height: template.layers.circle_mask.dimensions.height,
                crop: "disabled"
            },
            class_type: "ImageScale"
        };
        maskNode = "circle_mask_resized";
    }

    // 4. Composite base image with mask applied - creates circular crop effect
    // Using mask_type: "luminance" - white areas visible, black areas transparent
    workflow.prompt["comp_base_image"] = {
        inputs: {
            canvas: [lastNode, 0],
            source: ["base_image", 0],
            x: template.layers.circle_mask.position.x,
            y: template.layers.circle_mask.position.y,
            mask: [maskNode, 0],
            mask_type: template.layers.circle_mask.mask_type || "luminance",
            mask_x: 0,
            mask_y: 0,
            resize_source: false,
            target_width: 0,
            target_height: 0
        },
        class_type: "ImageCompositeWithOffset"
    };
    lastNode = "comp_base_image";

    // 5. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.headline, 'headline').local_path,
            font_size: getFont(template.layers.headline, 'headline').size,
            max_width: template.layers.headline.dimensions.width,
            text_color: template.layers.headline.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.headline, 'headline').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.headline.position.x,
            image_y: template.layers.headline.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 6. Get body_text properties and render
    if (template.layers.body_text) {
        workflow.prompt["body_image"] = {
            inputs: {
                text: inputs.body_text || "",
                font_path: getFont(template.layers.body_text, 'body_text').local_path,
                font_size: getFont(template.layers.body_text, 'body_text').size,
                max_width: template.layers.body_text.dimensions.width,
                text_color: template.layers.body_text.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.body_text, 'body_text').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_body"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["body_image", 0],
                image_x: template.layers.body_text.position.x,
                image_y: template.layers.body_text.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_body";
    }

    // 7. Get credit properties and render (if present)
    if (template.layers.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit || "",
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: template.layers.credit.dimensions.width,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // 8. Load logo from URL (if provided)
    if (inputs.logo_url) {
        workflow.prompt["logo_image"] = {
            inputs: {
                url: inputs.logo_url + "?t=" + Date.now(),
                resize_mode: "fit",
                target_width: template.layers.logo.dimensions.width,
                target_height: template.layers.logo.dimensions.height
            },
            class_type: "HTTPImageLoader"
        };

        workflow.prompt["comp_logo"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["logo_image", 0],
                image_x: template.layers.logo.position.x,
                image_y: template.layers.logo.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_logo";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// TEXT-ONLY DYNAMIC WORKFLOW (circle_shape_4 - text with decorative elements)
// Uses EmptyImage background + decorative elements from Figma + dynamic text
// ============================================================================

function buildTextOnlyDynamicWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create background with EmptyImage
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load decorative red line from Figma (if exists)
    if (template.layers.red_line) {
        workflow.prompt["red_line"] = {
            inputs: {
                image: getFigmaLayerFilename(template.layers.red_line.node_id)
            },
            class_type: "LoadImageWithAlpha"
        };

        workflow.prompt["comp_red_line"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["red_line", 0],
                image_x: template.layers.red_line.position.x,
                image_y: template.layers.red_line.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_red_line";
    }

    // 3. Render headline (using template font info directly)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.headline, 'headline').local_path,
            font_size: getFont(template.layers.headline, 'headline').size,
            max_width: template.layers.headline.dimensions.width,
            text_color: template.layers.headline.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.headline, 'headline').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.headline.position.x,
            image_y: template.layers.headline.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 4. Get body_text properties and render
    if (template.layers.body_text && inputs.body_text) {
        workflow.prompt["body_image"] = {
            inputs: {
                text: inputs.body_text,
                font_path: getFont(template.layers.body_text, 'body_text').local_path,
                font_size: getFont(template.layers.body_text, 'body_text').size,
                max_width: template.layers.body_text.dimensions.width,
                text_color: template.layers.body_text.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.body_text, 'body_text').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_body"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["body_image", 0],
                image_x: template.layers.body_text.position.x,
                image_y: template.layers.body_text.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_body";
    }

    // 5. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// WEATHER OVERLAY WORKFLOW (weather_color_overlay - cityscape with teal circle)
// Uses EmptyImage background + decorative layer from Figma + banner + text
// ============================================================================

function buildWeatherOverlayWorkflow(workflow, template, inputs) {
    let lastNode = null;

    // 1. Create background with EmptyImage (navy blue)
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load decorative background layer from Figma (cityscape + teal circle overlay)
    workflow.prompt["background_layer"] = {
        inputs: {
            image: getFigmaLayerFilename(template.layers.background_layer.node_id)
        },
        class_type: "LoadImageWithAlpha"
    };

    // Use ImageCompositeWithOffset for negative coordinates
    workflow.prompt["comp_background"] = {
        inputs: {
            canvas: [lastNode, 0],
            source: ["background_layer", 0],
            x: template.layers.background_layer.position.x,
            y: template.layers.background_layer.position.y,
            resize_source: false,
            target_width: 0,
            target_height: 0
        },
        class_type: "ImageCompositeWithOffset"
    };
    lastNode = "comp_background";

    // 3. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // 4. Render banner text with red background (using template font info)
    workflow.prompt["banner_image"] = {
        inputs: {
            text: inputs.banner.toUpperCase(),
            font_path: getFont(template.layers.banner, 'banner').local_path,
            font_size: getFont(template.layers.banner, 'banner').size,
            max_width: template.layers.banner.dimensions.width,
            text_color: template.layers.banner.color,
            x: 0,
            y: 0,
            padding: 15,
            background_color: template.layers.banner.background_color,
            text_align: "center",
            line_height: getFont(template.layers.banner, 'banner').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_banner"] = {
        inputs: {
            canvas: [lastNode, 0],
            source: ["banner_image", 0],
            x: template.layers.banner.position.x,
            y: template.layers.banner.position.y,
            resize_source: false,
            target_width: 0,
            target_height: 0
        },
        class_type: "ImageCompositeWithOffset"
    };
    lastNode = "comp_banner";

    // 5. Render headline text (using template font info)
    workflow.prompt["headline_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            text_align: "center",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_headline"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["headline_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_headline";

    // 6. Get credit text properties and render (optional)
    if (inputs.credit && template.layers.credit) {
        workflow.prompt["credit_image"] = {
            inputs: {
                text: inputs.credit,
                font_path: getFont(template.layers.credit, 'credit').local_path,
                font_size: getFont(template.layers.credit, 'credit').size,
                max_width: template.layers.credit.dimensions.width,
                text_color: template.layers.credit.color,
                x: 0,
                y: 0,
                padding: 0,
                background_color: "#00000000",
            line_height: getFont(template.layers.credit, 'credit').line_height_px || 0
            },
            class_type: "FigmaTextWrapper"
        };

        workflow.prompt["comp_credit"] = {
            inputs: {
                base_image: [lastNode, 0],
                overlay_image: ["credit_image", 0],
                image_x: template.layers.credit.position.x,
                image_y: template.layers.credit.position.y,
                image_width: 0,
                image_height: 0,
                image_fit_mode: "fit",
                image_opacity: 1.0,
                output_width: 0,
                output_height: 0
            },
            class_type: "FigmaTemplateProcessor"
        };
        lastNode = "comp_credit";
    }

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// END SLIDE WORKFLOW (end_slide_1 through end_slide_4)
// Fully static end slides — text and logo are hardcoded
// Uses cover rectangles to hide static Figma content before overlaying rendered content
// ============================================================================

function buildEndSlideWorkflow(workflow, template, inputs) {
    // End slides are fully static — always use the same text and logos
    const END_SLIDE_NEWSROOM_LOGO = "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/newsroom/white_transparent%20(1).png";
    const END_SLIDE_APP_LOGO = "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47_B2B_STORAGE/logos/app%20logo.png";
    inputs.headline = "Read the full article by tapping on our link-in-bio.";
    inputs.cta_text = "FOLLOW US FOR MORE NEWS & STORIES";
    inputs.app_cta_text = "DOWNLOAD THE A47 APP NOW";
    inputs.logo_url = END_SLIDE_NEWSROOM_LOGO;
    inputs.app_logo_url = END_SLIDE_APP_LOGO;

    let lastNode = null;

    // 1. Create background with EmptyImage (dark navy gradient base)
    workflow.prompt["background"] = {
        inputs: {
            width: template.frame.width,
            height: template.frame.height,
            color: hexToInt(template.frame.background_color),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };
    lastNode = "background";

    // 2. Load logo from URL
    workflow.prompt["logo_image"] = {
        inputs: {
            url: inputs.logo_url + "?t=" + Date.now(),
            resize_mode: "fit",
            target_width: template.layers.logo.dimensions.width,
            target_height: template.layers.logo.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_logo"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["logo_image", 0],
            image_x: template.layers.logo.position.x,
            image_y: template.layers.logo.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_logo";

    // 3. Render text_box (headline/instruction) using template font info
    workflow.prompt["text_box_image"] = {
        inputs: {
            text: inputs.headline,
            font_path: getFont(template.layers.text_box, 'text_box').local_path,
            font_size: getFont(template.layers.text_box, 'text_box').size,
            max_width: template.layers.text_box.dimensions.width,
            text_color: template.layers.text_box.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.text_box, 'text_box').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_text_box"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["text_box_image", 0],
            image_x: template.layers.text_box.position.x,
            image_y: template.layers.text_box.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_text_box";

    // 4. Load arrow icon from Figma
    workflow.prompt["arrow_icon"] = {
        inputs: {
            image: getFigmaLayerFilename(template.layers.arrow.node_id)
        },
        class_type: "LoadImageWithAlpha"
    };

    workflow.prompt["comp_arrow"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["arrow_icon", 0],
            image_x: template.layers.arrow.position.x,
            image_y: template.layers.arrow.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_arrow";

    // 5. Load divider line from Figma
    workflow.prompt["divider_line"] = {
        inputs: {
            image: getFigmaLayerFilename(template.layers.divider_line.node_id)
        },
        class_type: "LoadImageWithAlpha"
    };

    workflow.prompt["comp_divider"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["divider_line", 0],
            image_x: template.layers.divider_line.position.x,
            image_y: template.layers.divider_line.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_divider";

    // 6. Render CTA text (using template font info)
    workflow.prompt["cta_image"] = {
        inputs: {
            text: inputs.cta_text,
            font_path: getFont(template.layers.cta_text, 'cta_text').local_path,
            font_size: getFont(template.layers.cta_text, 'cta_text').size,
            max_width: template.layers.cta_text.dimensions.width,
            text_color: template.layers.cta_text.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.cta_text, 'cta_text').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_cta"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["cta_image", 0],
            image_x: template.layers.cta_text.position.x,
            image_y: template.layers.cta_text.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_cta";

    // 7. Build dynamic app CTA button
    // 7a. Load button background from Figma (includes static text/icon but we'll cover them)
    workflow.prompt["app_cta_bg"] = {
        inputs: {
            image: getFigmaLayerFilename(template.layers.app_cta.node_id)
        },
        class_type: "LoadImageWithAlpha"
    };

    workflow.prompt["comp_app_cta_bg"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["app_cta_bg", 0],
            image_x: template.layers.app_cta.position.x,
            image_y: template.layers.app_cta.position.y,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_app_cta_bg";

    // 7b. Create dark cover rectangle for text area (hides static text from Figma export)
    workflow.prompt["text_cover_rect"] = {
        inputs: {
            width: 265,
            height: 68,
            color: hexToInt("#0d0d25"),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };

    workflow.prompt["comp_text_cover"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["text_cover_rect", 0],
            image_x: template.layers.app_cta.position.x + 26,
            image_y: template.layers.app_cta.position.y + 28,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_text_cover";

    // 7c. Create dark cover rectangle for icon area (hides static icon)
    workflow.prompt["icon_cover_rect"] = {
        inputs: {
            width: 80,
            height: 80,
            color: hexToInt("#0d0d25"),
            batch_size: 1
        },
        class_type: "EmptyImage"
    };

    workflow.prompt["comp_icon_cover"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["icon_cover_rect", 0],
            image_x: template.layers.app_cta.position.x + 294,
            image_y: template.layers.app_cta.position.y + 22,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_icon_cover";

    // 7d. Get app CTA text properties and render dynamically
    // 7d. Render app CTA text (using template font info)
    workflow.prompt["app_cta_text_image"] = {
        inputs: {
            text: inputs.app_cta_text,
            font_path: getFont(template.layers.app_cta_text, 'app_cta_text').local_path,
            font_size: getFont(template.layers.app_cta_text, 'app_cta_text').size,
            max_width: template.layers.app_cta_text.dimensions.width,
            text_color: template.layers.app_cta_text.color,
            x: 0,
            y: 0,
            padding: 0,
            background_color: "#00000000",
            line_height: getFont(template.layers.app_cta_text, 'app_cta_text').line_height_px || 0
        },
        class_type: "FigmaTextWrapper"
    };

    workflow.prompt["comp_app_cta_text"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["app_cta_text_image", 0],
            image_x: template.layers.app_cta.position.x + 30,
            image_y: template.layers.app_cta.position.y + 32,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_app_cta_text";

    // 7e. Load app icon (A47 app logo — different from top-left newsroom logo)
    workflow.prompt["app_icon_image"] = {
        inputs: {
            url: inputs.app_logo_url + "?t=" + (Date.now() + 1),
            resize_mode: "fit",
            target_width: template.layers.app_icon.dimensions.width,
            target_height: template.layers.app_icon.dimensions.height
        },
        class_type: "HTTPImageLoader"
    };

    workflow.prompt["comp_app_icon"] = {
        inputs: {
            base_image: [lastNode, 0],
            overlay_image: ["app_icon_image", 0],
            image_x: template.layers.app_cta.position.x + 297,
            image_y: template.layers.app_cta.position.y + 25,
            image_width: 0,
            image_height: 0,
            image_fit_mode: "fit",
            image_opacity: 1.0,
            output_width: 0,
            output_height: 0
        },
        class_type: "FigmaTemplateProcessor"
    };
    lastNode = "comp_app_icon";

    // Output nodes
    addOutputNodes(workflow, lastNode, inputs.template_id);

    return workflow;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

// Convert hex color string to integer (for EmptyImage node)
function hexToInt(hex) {
    // Remove # if present
    const cleanHex = hex.replace('#', '');
    return parseInt(cleanHex, 16);
}

function addOutputNodes(workflow, lastNode, templateId) {
    workflow.prompt["preview"] = {
        inputs: { images: [lastNode, 0] },
        class_type: "PreviewImage"
    };
    workflow.prompt["save"] = {
        inputs: {
            images: [lastNode, 0],
            filename_prefix: `${templateId || 'output'}_n8n`
        },
        class_type: "SaveImage"
    };
}


// ============================================================================
// STANDALONE CLI ENTRY POINT
// Usage: node carousel_workflow_builder.js '{"template_id":"...", "inputs":{...}}'
// Output: ComfyUI workflow JSON to stdout
// ============================================================================

const args = process.argv[2];
if (!args) {
    console.error(JSON.stringify({ error: "Usage: node carousel_workflow_builder.js '<json>'" }));
    process.exit(1);
}

try {
    const { template_id, inputs } = JSON.parse(args);
    
    if (!template_id) {
        throw new Error("Missing template_id");
    }
    if (!inputs) {
        throw new Error("Missing inputs object");
    }
    
    const workflow = buildWorkflow(template_id, inputs);
    console.log(JSON.stringify(workflow));
} catch (e) {
    console.error(JSON.stringify({ error: e.message }));
    process.exit(1);
}
