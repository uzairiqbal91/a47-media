
The creator questions you should ask (so the guideline is truly “theirs”)

Think of this as the “Creator Lens Intake”. These questions are designed to produce a consistent editorial + production guideline without you hardcoding any one brand.

1) Identity + promise (what you’re known for)
	•	What are you the go-to person for explaining?
	•	What’s your “one sentence promise” to the audience?
	•	What do you refuse to do even if it gets views? (red lines)
	•	What’s a belief you hold that shapes how you interpret news?

2) Audience reality (who you’re speaking to)
	•	Who is your audience in one sentence? (age, region, sophistication)
	•	What do they already assume that you want to challenge?
	•	What makes them stop scrolling? (data, drama, clarity, humor, empathy)
	•	What makes them trust you?

3) Point of view style (how you “tilt” the story)
	•	Are you: neutral explainer / values-forward / advocate / skeptic / satirist?
	•	When you disagree with something, do you say it directly or imply it?
	•	Do you want to “steelman” opposing views, or focus on one lens only?
	•	How should uncertainty be handled? (say “we don’t know”, or omit)

4) Hook + pacing preferences
	•	Hook types you like: curiosity, contrarian, shock, empathy, data, mystery?
	•	Do you want hooks to be consistent or rotated for variety?
	•	Your pacing: rapid-fire, calm, cinematic, “teacher mode”, comedic beats?

5) Proof of what works (reverse-engineering)
	•	3 posts that did well: why do you think they worked?
	•	1 post that flopped: what likely killed it?
	•	What do you want more of: followers, leads, credibility, community?

6) Brand “surface area” (style rules)
	•	Voice adjectives: e.g., sharp, warm, sarcastic, minimalist, cinematic
	•	“Words I always say” + “words I never say”
	•	Visual identity: typography vibe, colors, chart style, overlays, meme tolerance
	•	Caption rules: short lines vs paragraphs, emoji/no emoji, punctuation style

⸻

JSON headers + subheaders (schema for the guideline)

Here’s a clean JSON skeleton you can reuse for any creator. (This is the structure you’ll fill from their answers, and later apply to the Wikipedia article.)

{
  "guideline": {
    "meta": {
      "version": "1.0",
      "created_at": "",
      "creator_name": "",
      "primary_platforms": [],
      "primary_formats": []
    },
    "creator_lens_intake": {
      "identity_promise": {
        "one_line_promise": "",
        "topics_of_authority": [],
        "values_and_red_lines": {
          "must_do": [],
          "must_not_do": [],
          "sensitive_topics_policy": ""
        }
      },
      "audience_profile": {
        "who_they_are": "",
        "what_they_care_about": [],
        "what_they_already_know": "",
        "trust_triggers": [],
        "scroll_stoppers": []
      },
      "point_of_view": {
        "stance_type": "",
        "default_interpretation_lens": [],
        "fairness_policy": {
          "steelman_opposing_view": true,
          "how_to_handle_uncertainty": ""
        }
      },
      "hook_and_pacing": {
        "preferred_hook_types": [],
        "hook_rotation_rule": "",
        "pacing_style": "",
        "tone_adjectives": []
      },
        "production_constraints": {
          "turnaround_time": "",
          "editing_complexity": "",
          "available_assets": []
        }
      },
      "examples_and_success_metrics": {
        "top_performing_examples": [],
        "flops_and_learnings": [],
        "success_metrics": {
          "attention": ["watch_time", "reading_time", "listening_time", "viewing_duration"],
          "engagement": ["shares", "comments", "bookmarks", "reactions"]
        }
      }
    },
    "editorial_rules": {
      "what_counts_as_the_story": {
        "focus_priority": ["people", "stakes", "timeline", "incentives", "consequences"],
        "what_to_deprioritize": []
      },
      "truth_and_safety": {
        "wikipedia_handling": "use_entire_article",
        "claims_policy": "",
        "defamation_and_sensitivity_guardrails": []
      },
      "angle_philosophy": {
        "angle_count_rule": "3_to_5",
        "angle_selection_criteria": ["novelty", "clarity", "stakes", "relatability", "platform_fit"]
      }
    },
    "story_system": {
      "story_styles_enabled": [],
      "default_story_style_selection_logic": "",
      "beat_template": {
        "beat_1_hook": "",
        "beat_2_context": "",
        "beat_3_turning_point": "",
        "beat_4_impact": "",
        "beat_5_takeaway": ""
      }
    },
    "wikipedia_to_story_pipeline": {
      "extraction": {
        "entities": [],
        "timeline": [],
        "stakes": [],
        "conflicts": [],
        "numbers_and_metrics": [],
        "quotes_and_definitions": []
      },
      "compression_rules": {
        "what_to_keep": [],
        "what_to_cut": [],
        "how_to_summarize": ""
      },
      "angle_generation_rules": {
        "angle_types_to_generate": [],
        "angle_output_format": {
          "title": "",
          "one_sentence_thesis": "",
          "who_is_the_hero": "",
          "antagonist_or_force": "",
          "stakes": "",
          "3_key_beats": [],
          "recommended_hook": ""
        }
      }
    },
    "outputs": {
      "angle_menu": [],
      "storyboard": {
        "scenes": [
          {
            "scene_number": 1,
            "goal": "",
            "on_screen": "",
            "voiceover_or_script": "",
            "visual_prompt": "",
            "pacing_note": ""
          }
        ]
      }
    },
    "qa_checks": {
      "clarity_checks": [],
      "logic_checks": [],
      "engagement_checks": [],
      "risk_checks": []
    }
  }
}

This schema is intentionally “creator-first”: you can plug in any creator’s answers, and the system becomes their consistent lens.



Below is the v1 system: (1) the onboarding questionnaire (exhaustive across your 6 themes), (2) the Markdown master guideline template that gets produced from the answers

⸻

1) Creator Lens Intake (Onboarding) — exhaustive question bank

Design goals:
	•	Covers your 6 themes thoroughly
	•	Produces enough structure for consistent generation
	•	Includes conflict resolution choices during onboarding (your choice #4)
	•	Written so creators can answer fast, but depth is possible

Theme 1 — Identity + promise (what you’re known for)

1.1 One-line identity
	•	In one sentence: “I help [audience] understand [topic] so they can [outcome], in a [vibe] way.”
	•	What 3 words should people associate with your content?

1.2 Your editorial mission
	•	What is your content trying to change in the world? (beliefs, behavior, awareness)
	•	What’s the single biggest thing you want your audience to feel after consuming your content?

1.3 Your “always / never” rules
	•	Always include: (pick 3–7) clarity, empathy, data, nuance, actionability, humor, skepticism, optimism, urgency, elegance, cultural sensitivity, etc.
	•	Never include: (pick 3–10) dunking, name-calling, snark, conspiracy tone, moral panic, sensationalism, overly academic tone, “both sides” false balance, etc.

1.4 Your credibility posture
	•	Why should someone trust you? (experience, process, transparency, sourcing style)
	•	Do you want to explicitly show your process (e.g., “here’s what we know / don’t know”) or keep it invisible?

1.5 Topic boundaries
	•	Topics you love covering (list 5–20)
	•	Topics you avoid (list)
	•	Topics you cover only with constraints (e.g., politics only as economics/human impact)

1.6 Risk posture
	•	Are you comfortable calling out institutions/companies/people by name?
	•	Do you prefer “institutional critique without proper nouns”?
	•	What’s your tolerance for controversy? (low / medium / high)

⸻

Theme 2 — Audience reality (who you’re speaking to)

2.1 Audience description
	•	Describe your audience in one paragraph: who they are, what they do, where they live, what they care about.
	•	What is their baseline knowledge level for your typical topics? (beginner / informed / expert)

2.2 Audience jobs-to-be-done
	•	Why do they consume your content? (pick up to 5)
	•	keep up, understand complex things, feel smart, form opinions, win debates, make money, stay safe, be entertained, reduce anxiety, etc.
	•	What are their top 3 anxieties or frustrations that your content soothes?

2.3 Trust triggers + skepticism triggers
	•	What makes them trust you instantly?
	•	What makes them doubt you instantly?

2.4 Attention triggers
	•	What stops their scroll: (pick) a bold claim, a weird fact, a clear chart, a personal story, an emotional hook, a “here’s the twist,” etc.
	•	What loses them: long intros, too many caveats, jargon, monotone, too many names, too much context, etc.

2.5 Interaction preferences
	•	Do you want to invite disagreement in comments, or keep the vibe “calm + consensus”?
	•	Do you want direct calls-to-action? (comment / share / save / follow / read more)

⸻

Theme 3 — POV style (how you tilt the story)

3.1 Your stance type
Choose your default:
	•	neutral explainer
	•	values-forward explainer (principles, not ideology)
	•	advocate (persuasive)
	•	skeptic / mythbuster
	•	satirist
	•	narrative storyteller
	•	investigative vibe (process + evidence)

3.2 Your default lens (how you interpret events)
Pick 3–8 lenses you frequently apply:
	•	incentives / follow the money
	•	power and institutions
	•	human impact
	•	tech and second-order effects
	•	culture and identity
	•	law and governance
	•	markets and economics
	•	history and precedent
	•	strategy and game theory
	•	ethics and accountability

3.3 Fairness + uncertainty policy
	•	When there are multiple perspectives, do you:
	•	steelman opposing views
	•	mention briefly
	•	ignore and focus on your chosen lens
	•	When facts are uncertain, do you:
	•	explicitly say “we don’t know”
	•	hedge lightly
	•	avoid the point

3.4 What you optimize for
Rank these:
	•	clarity
	•	fairness/nuance
	•	emotional impact
	•	novelty
	•	usefulness/actionability
	•	persuasion
	•	entertainment

3.5 Conflict resolution chooser (your spec #4)
If your answers conflict later (e.g., “neutral” + “hot takes”), choose ONE priority rule:
	•	A) Truth + clarity first, then tone, then virality
	•	B) Tone/brand first, then clarity, then truth framing (still no fabrication)
	•	C) Virality first (still no fabrication), then clarity, then tone
	•	D) You decide case-by-case (system will ask you when conflicts arise)

⸻

Theme 4 — Hook + pacing preferences

4.1 Hook comfort
Which hook styles are allowed? (choose all that fit)
	•	curiosity (“here’s the twist”)
	•	contrarian (“everyone thinks X, but…”)
	•	stakes (“this affects you because…”)
	•	data point (“the number you need to see…”)
	•	narrative cold open (drop into a scene)
	•	question hook
	•	mythbusting hook
	•	emotional hook

4.2 Hook intensity
	•	low / medium / high intensity
	•	Any banned hook styles? (e.g., “you’re being lied to”)

4.3 Pacing style
Choose default pacing:
	•	rapid + punchy
	•	calm + guided
	•	cinematic + dramatic
	•	playful + humorous
	•	analytical + structured
	•	conversational + intimate

4.4 Language + voice rules
	•	Words/phrases you always use
	•	Words/phrases you never use
	•	Swearing allowed? (none / mild / frequent)
	•	Emoji policy (none / minimal / expressive)

⸻

Theme 5 — Proof of what works (reverse-engineering)

5.1 Top performers
For each of 3 examples:
	•	link or paste
	•	what was the hook?
	•	what was the “payoff”?
	•	why did it work (your hypothesis)?
	•	audience reaction pattern (comments, saves, watch time)

5.2 Flops
For 1–3 flops:
	•	what likely went wrong?
	•	what would you change?

5.3 Your success metrics
	•	Primary metric by content type (watch time / reading time / listening time / viewing duration)
	•	Secondary metrics: shares, bookmarks, comments, reactions
	•	What’s the #1 behavior you want? (save, share, comment, follow)

⸻

Theme 6 — Brand surface area (style rules)

6.1 Tone palette
Pick 3–8 adjectives: warm, sharp, minimalist, glossy, comedic, academic-lite, rebellious, sincere, calm, urgent, etc.

6.2 Structure preferences
	•	Do you like numbered lists?
	•	Do you like “here’s what it means” sections?
	•	Do you like ending with a takeaway?

6.3 Visual vibe (even if format is chosen later)
	•	Minimal text on screen vs text-heavy
	•	Chart/diagram appetite (low/medium/high)
	•	Meme tolerance (none/low/medium/high)
	•	Use of metaphors/analogies (low/medium/high)

6.4 Repetition rules
	•	Do you want signature phrases repeated for brand recognition?
	•	Do you want recurring segments? (e.g., “48-hour context”, “why this matters”, “the real incentive”)

⸻

2) Markdown Master Guideline (the saved, editable document)

This is what your product should generate after onboarding. Users can edit it. This is the “source of truth”.

# Creator Lens Guidelines (Master)

## 1) Identity & Promise
**One-line promise:**  
- ...

**What I’m known for (3 words):**  
- ...

**Editorial mission:**  
- ...

**Always include:**  
- ...

**Never include:**  
- ...

**Credibility posture (why trust me):**  
- ...

**Topic boundaries:**  
- Love covering: ...
- Avoid: ...
- Conditional: ...

**Risk posture:**  
- Naming names: (Yes/No/Sometimes)  
- Institutional critique without proper nouns: (Yes/No)  
- Controversy tolerance: (Low/Medium/High)

---

## 2) Audience Reality
**Who my audience is:**  
- ...

**Baseline knowledge:**  
- ...

**Jobs-to-be-done (why they watch/read):**  
- ...

**Anxieties/frustrations I address:**  
- ...

**Trust triggers:**  
- ...

**Skepticism triggers:**  
- ...

**Scroll stoppers:**  
- ...

**What loses them:**  
- ...

**Interaction preference:**  
- Comments vibe: (Debate-friendly / Calm consensus / Mixed)
- CTA comfort: (None / Light / Direct)

---

## 3) Point of View Style
**Default stance type:**  
- ...

**My default lenses (choose 3–8):**  
- ...

**Fairness policy:**  
- Perspectives: (Steelman / Mention briefly / Focus one lens)
- Uncertainty: (Explicit / Light hedge / Avoid)

**Optimization ranking:**  
1. ...
2. ...
3. ...

**Conflict resolution rule (choose one):**  
- ...

---

## 4) Hook + Pacing Preferences
**Allowed hook styles:**  
- ...

**Banned hook styles:**  
- ...

**Hook intensity:**  
- ...

**Pacing style:**  
- ...

**Language rules:**  
- Always say: ...
- Never say: ...
- Swearing: ...
- Emoji: ...

---

## 5) Proof of What Works
### Top Performers
1) Link: ...
- Why it worked (hypothesis): ...
- Hook type: ...
- Payoff type: ...
- Audience reaction: ...

2) ...

3) ...

### Flops & Learnings
1) Link: ...
- What went wrong: ...
- What I’d change: ...

**Success metrics:**  
- Primary: ...
- Secondary: ...

---

## 6) Brand Surface Area (Style Rules)
**Tone adjectives:**  
- ...

**Structure preferences:**  
- ...

**Visual vibe preferences:**  
- ...

**Repetition rules:**  
- Signature phrases: ...
- Recurring segments: ...

---

## “When I tell a story, it should feel like…”
(One paragraph, written by the creator in their own words.)


⸻

3) JSON Schema (derived from Markdown) + “Update JSON” rules

This is the machine format your AI uses. It’s updated only when the user clicks “Update JSON”.

JSON Schema (v1)

{
  "creator_lens": {
    "meta": {
      "version": "1.0",
      "updated_at": "",
      "creator_name": ""
    },
    "identity_promise": {
      "one_line_promise": "",
      "known_for_3_words": [],
      "editorial_mission": "",
      "always_include": [],
      "never_include": [],
      "credibility_posture": "",
      "topic_boundaries": {
        "love": [],
        "avoid": [],
        "conditional": []
      },
      "risk_posture": {
        "naming_names": "sometimes",
        "no_proper_nouns_critique": false,
        "controversy_tolerance": "medium"
      }
    },
    "audience_reality": {
      "audience_description": "",
      "baseline_knowledge": "informed",
      "jobs_to_be_done": [],
      "anxieties_addressed": [],
      "trust_triggers": [],
      "skepticism_triggers": [],
      "scroll_stoppers": [],
      "lose_triggers": [],
      "interaction_preference": {
        "comments_vibe": "mixed",
        "cta_comfort": "light"
      }
    },
    "pov_style": {
      "stance_type": "",
      "default_lenses": [],
      "fairness_policy": {
        "perspectives": "mention_briefly",
        "uncertainty_handling": "explicit"
      },
      "optimization_ranking": [],
      "conflict_resolution_rule": "A"
    },
    "hook_pacing": {
      "allowed_hook_styles": [],
      "banned_hook_styles": [],
      "hook_intensity": "medium",
      "pacing_style": "",
      "language_rules": {
        "always_say": [],
        "never_say": [],
        "swearing": "none",
        "emoji_policy": "minimal"
      }
    },
    "proof_of_what_works": {
      "top_performers": [
        {
          "link_or_text": "",
          "why_it_worked_hypothesis": "",
          "hook_type": "",
          "payoff_type": "",
          "reaction_pattern": ""
        }
      ],
      "flops": [
        {
          "link_or_text": "",
          "what_went_wrong": "",
          "what_to_change": ""
        }
      ],
      "success_metrics": {
        "primary_by_type": {
          "video": "watch_time",
          "text": "reading_time",
          "audio": "listening_time",
          "graphic": "viewing_duration"
        },
        "secondary": ["shares", "comments", "bookmarks", "reactions"],
        "primary_behavior_goal": "share"
      }
    },
    "brand_surface_area": {
      "tone_adjectives": [],
      "structure_preferences": [],
      "visual_vibe": {
        "text_density": "balanced",
        "chart_appetite": "medium",
        "meme_tolerance": "low",
        "metaphor_appetite": "medium"
      },
      "repetition_rules": {
        "signature_phrases": [],
        "recurring_segments": []
      },
      "creator_story_feel_paragraph": ""
    }
  }
}

Markdown → JSON derivation rules (deterministic)
	•	Each Markdown section header maps to a JSON object.
	•	Bullet lists map to arrays.
	•	Yes/No fields map to booleans or enums.
	•	Freeform paragraphs map to strings.
	•	If a user edits Markdown and breaks a list into prose, JSON generator should:
	•	attempt to split by commas/semicolons/newlines
	•	if ambiguous, store as a single string and log a “needs review” warning.

