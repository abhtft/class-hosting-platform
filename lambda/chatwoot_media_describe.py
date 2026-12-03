"""Drafting a media description from the photo itself (plan: docs/BULK-IMPORT-PLAN.md Phase 3 in the Studio repo). Studio's "Describe with AI" toggle in the bulk-upload table calls
this once per photo already uploaded. One model call, using the version's or draft's own provider/model - whatever the business already has configured (Gemini's free trial, a cheap
Bedrock model...) - so the cost is whatever that model costs, not a platform-fixed choice. The worker (chatwoot_api.py, kind `media_describe`) asks the model ONCE per photo; the owner
reviews and can edit the text in Studio before it is saved anywhere - nothing here writes the media list.

Only a photo can be described this way (not a video or a document); the image is sent at the size it was uploaded (already capped by chatwoot.mediaImageMaxKB) - no resizing here,
left for a later phase if it is ever needed. Bedrock's Converse request does not carry an image through yet (chatwoot_api.media_describe refuses a business on Bedrock rather than
write a caption blind); only Gemini looks at the photo for now.
"""
import base64
import re

import platform_settings

MAX_TOKENS = platform_settings.value("chatwoot.mediaDescribeMaxTokens")
MIME = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def describable(key):
    """True when this file is a photo the model can look at (a video or a document is not)."""
    return str(key).rsplit(".", 1)[-1].lower() in MIME


def messages(image_bytes, extension, language):
    """The model's request: one instruction plus the photo, inlined as the data URL an OpenAI-shaped chat endpoint already accepts for an image part."""
    rules = (f"Look at this photo from a small business's media library. Write ONE short sentence, in {language}, saying what it shows and, only if it is obvious from the image "
             "itself (a poster, a price list, a menu), when a customer-support agent should send it. Plain text only: no quotes, no markdown, nothing before or after the sentence.")
    data_url = f"data:{MIME[extension]};base64,{base64.b64encode(image_bytes).decode()}"
    return [{"role": "user", "content": [{"type": "text", "text": rules}, {"type": "image_url", "image_url": {"url": data_url}}]}]


def parse(text, limit):
    """The description out of the model's answer: one line, surrounding quotes trimmed, cut to `limit` characters; '' when the model wrote nothing usable."""
    line = re.sub(r"\s+", " ", str(text or "")).strip().strip("\"'")
    return line[:limit]
