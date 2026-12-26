"""A mobile number typed into a website chat (docs/SITE_CHAT.md, "A number typed into the chat"). Pure rules: no AWS, no model, nothing stored or logged.

Nobody watches a website chat, so a visitor's number is kept by the platform itself, before any hand-over and without waiting for the model to call a tool.
This file finds the number and the name in the visitor's words, reads "do not save it", and holds the fixed sentences. chatwoot_api.py decides when they apply.
Only the website channel uses it: on WhatsApp the number comes with the message.
"""
import re

import chatwoot_handover as handover

CHANNEL = "web_widget"
MASK = "[number not kept]"
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_PHONE = re.compile(r"(?<![\d+])(?:(?:\+|00)?91[\s.-]{0,2}|0)?[6-9](?:[\s.-]{0,2}\d){9}(?!\d)"  # an Indian mobile number, also with a 0 in front
                    r"|(?<![\d+])\+[1-9](?:[\s-]?\d){7,14}(?!\d)")  # another country's, only when written with its +

_REFUSE = re.compile(
    r"\b(?:don'?t|do not|never|no need to|without|please not)\s+(?:(?:please|ever|just)\s+)?(?:(?:sav(?:e|ing)|stor(?:e|ing))\b|(?:keep(?:ing)?|record(?:ing)?|not(?:e|ing))\s+(?:down\s+)?(?:my|this|the|it|any)\b)"
    r"|\b(?:don'?t|do not)\s+(?:want|like|wish)\s+(?:\w+\s+){0,3}(?:save|saved|store|stored)\b"
    r"|\b(?:save|store|note|record|rakh\w*)\s+(?:mat|mt)\b|\b(?:mat|mt)\s+(?:save|store|note|record|rakh\w*)\b"
    r"|\b(?:save|store|note|record)\s+(?:na|nahi|nahin|nhi)\s+ka?r(?:na|ne|o|iye|iyega|en|ein|e|na hai)?\b(?!\s+(?:pa|sak))"
    r"|\b(?:save|store)\s+kar\w*\s+ki\s+(?:zaroorat|zarurat|jaroorat|jarurat)\s+na")
_REFUSE_DEVANAGARI = re.compile(  # no \b or \w here: Python does not count Hindi vowel signs as word characters
    r"(?:सेव|स्टोर|नोट|सुरक्षित|रिकॉर्ड)\s+(?:मत|न|ना|नहीं)\s+(?:कर(?!\s+(?:पा|सक))|की)|(?:मत|न)\s+(?:सेव|स्टोर|नोट|सुरक्षित|रख)|रखना\s+मत|नंबर\s+(?:मत|नहीं)\s+रख")
_DELETE = re.compile(r"\b(?:delete|remove|erase)\s+(?:my|this|the)\s+(?:\w+\s+)?(?:number|details|data)\b|\b(?:number|details)\s+(?:hata|delete|remove)\b|नंबर\s+(?:हटा|डिलीट)")

_NAME = re.compile(r"(?:\bmy name is|\bname\s*(?:is|:|-)|\bthis is|\bi am|\bi'm|\bmera naam|\bmera name|\bnaam\s*(?::|-)?|\bmain|मेरा नाम|नाम\s*(?::|-)?)\s+([^\d,.;:!?\n|]{2,60})", re.I)
_NAME_END = re.compile(r"\s+(?:hai|hoon|hu|hun|h|है|हूँ|हूं|and|aur|और|my|mera|meri|मेरा|मेरी|number|mobile|phone|from|se|here|speaking|bol|calling)(?=\s|$)", re.I)
_LETTERS = re.compile(r"[^\W\d_](?:[^\W\d_]|[\u0900-\u0963.'’-])*")
_NOT_NAMES = frozenset((
    "a about aana actually admission again am and any at aur bat batao batch best book booking buy call callback can chahiye check class classes contact course cost demo details do enquiry "
    "fee fees for free from good great haan hai have hello help here hey hi hii how i in info information interested is it join jaldi karo kal kar karna karo kare kijiye ka ke ki ko kya later "
    "liye looking main me mera meri message mobile morning mujhe my name namaste need new no not note now number of ok okay on phone please pls plz price ready regarding reply se send sir "
    "sorry thanks thank text the this to today tomorrow urgent visit want whatsapp what when where why yes you your madam ma'am student parent "
    "नंबर मेरा मेरी मुझे कॉल करो करें फोन मोबाइल है हाँ जी नमस्ते फीस और का की के को कृपया चाहिए").split())

_SORRY = {
    "distress": {"en": "I am really sorry you are feeling this way. You do not have to face it alone: if you are in danger, please reach someone you trust or your local emergency number right now.",
                 "hi": "मुझे बहुत दुख है कि आप ऐसा महसूस कर रहे हैं। आप अकेले नहीं हैं: अगर आप खतरे में हैं, तो अभी किसी भरोसेमंद व्यक्ति या आपातकालीन नंबर से संपर्क करें।",
                 "hinglish": "Mujhe bahut dukh hai ki aap aisa mehsoos kar rahe hain. Aap akele nahi hain: agar aap khatre mein hain, to abhi kisi bharosemand vyakti ya emergency number se sampark karein."},
    "complaint": {"en": "We are sorry about this.", "hi": "इसके लिए हमें खेद है।", "hinglish": "Iske liye hum maafi chahte hain."},
    "unanswered": {"en": "Sorry, I could not answer that.", "hi": "माफ़ कीजिए, मैं इसका जवाब नहीं दे पाया।", "hinglish": "Maaf kijiye, iska jawab nahi mil paya."},
}
LINES = {
    "saved": {"en": "Thank you, we have your number. Our team will call you soon.",
              "hi": "धन्यवाद, आपका नंबर हमें मिल गया है। हमारी टीम जल्द ही आपको कॉल करेगी।",
              "hinglish": "Dhanyavaad, aapka number humein mil gaya hai. Hamari team jaldi aapko call karegi."},
    "ask": {"en": "Please type your name and mobile number here, and our team will call you.",
            "hi": "कृपया अपना नाम और मोबाइल नंबर यहाँ लिखें, हमारी टीम आपको कॉल करेगी।",
            "hinglish": "Kripya apna naam aur mobile number yahan likhein, hamari team aapko call karegi."},
    "not_saved": {"en": "Sorry, your number could not be saved just now. Please contact us directly.",
                  "hi": "माफ़ कीजिए, आपका नंबर अभी सेव नहीं हो पाया। कृपया हमसे सीधे संपर्क करें।",
                  "hinglish": "Maaf kijiye, aapka number abhi save nahi ho paya. Kripya humse seedhe sampark karein."},
    "contact": {"en": "Please contact us directly and our team will help you.", "hi": "कृपया हमसे सीधे संपर्क करें, हमारी टीम आपकी मदद करेगी।",
                "hinglish": "Kripya humse seedhe sampark karein, hamari team aapki madad karegi."},
    "refused": {"en": "Okay, your number has not been saved. You can ask me anything else here.", "hi": "ठीक है, आपका नंबर सेव नहीं किया गया है। आप यहाँ कुछ और पूछ सकते हैं।",
                "hinglish": "Theek hai, aapka number save nahi kiya gaya hai. Aap yahan kuch aur pooch sakte hain."},
    "delete": {"en": "To have your details removed, please contact us directly.", "hi": "अपनी जानकारी हटवाने के लिए कृपया हमसे सीधे संपर्क करें।",
               "hinglish": "Apni details hatwane ke liye kripya humse seedhe sampark karein."},
}


def on_website(context):
    return (context or {}).get("channel") == CHANNEL


def _plain(text):
    return str(text or "").translate(_DIGITS).replace("’", "'")


def phone_in(text):
    """The first mobile number in the text, as typed, or ""."""
    found = _PHONE.search(_plain(text))
    return found.group(0) if found else ""


def refusal(text):
    """"refused" when the message says not to save the number, "delete" when it asks to remove it, else ""."""
    low = " ".join(_plain(text).lower().split())
    if _REFUSE.search(low) or _REFUSE_DEVANAGARI.search(low):
        return "refused"
    return "delete" if _DELETE.search(low) else ""


def mask(text):
    """The message without its numbers, for a visitor who said not to save them: the bot and its tools never see them."""
    return _PHONE.sub(MASK, _plain(text))


def masked_history(history):
    """The earlier turns, with the numbers of refused messages taken out."""
    return [{**turn, "c": mask(turn["c"])} if phone_in(turn.get("c")) and refusal(turn.get("c")) else turn for turn in history or []]


def _as_name(words):
    words = _LETTERS.findall(words)
    if not 1 <= len(words) <= 3 or any(len(w) < 2 and len(words) == 1 or w.lower() in _NOT_NAMES for w in words):
        return ""
    return " ".join(words)[:80]


def name_in(text, history=None):
    """The visitor's name: said in so many words, or what is left beside the number when that is one to three words that can be a name; else the same from
    message just before, when the bot had asked for a name. "" when it is not clear: the lead then has the message itself."""
    text = _plain(text)
    said = _NAME.search(text)
    if said:
        name = _as_name(_NAME_END.split(said.group(1), maxsplit=1)[0])
        if name:
            return name
    name = _as_name(_PHONE.sub(" ", text))
    asked = len(history or []) > 1 and re.search(r"\b(?:name|naam)\b|नाम", str(history[-2].get("b") or "").lower())
    return name or (name_in(history[-1].get("c")) if asked else "")


def sentence(kind, language, reason=None):
    """One of the fixed sentences in the bot's language, with a word of care first for distress, a complaint or a question that could not be answered."""
    language = language if language in LINES[kind] else "en"
    first = "unanswered" if reason and reason not in handover.TRIGGERS or reason == "stuck" else reason
    return " ".join(([_SORRY[first][language]] if first in _SORRY else []) + [LINES[kind][language]])


def saved_before(history):
    """Whether the bot already said in this conversation that it has the visitor's number."""
    return any(line in str(turn.get("b") or "") for turn in history or [] for line in LINES["saved"].values())
