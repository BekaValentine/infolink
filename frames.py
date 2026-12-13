"""The built-in frames: the kinds of relationship every workspace starts with.

A frame names a kind of relationship and its roles. Each role has a direction on the Neighbourhood map
(up: broader, down: more specific, side: to the right), a colour, a phrase describing a filler in terms of
the others ({Role} is replaced by that role's fillers), and whether it is core: a relationship that leaves a
core role empty shows it as a gap to fill. People can edit these and add their own in the Frames dialog;
each workspace keeps its own copy in data/frames.json.
"""


def role(name, d, color, phrase, core=True):
    return {"name": name, "dir": d, "color": color, "phrase": phrase, "core": core}


FRAMES = {
    "generalization": {"name": "Generalization", "description": "A broader topic and a more specific one.",
                       "roles": [role("General", "up", "#1E1F1C", "is the broader topic over {Specific}"),
                                 role("Specific", "down", "#5E6B4E", "is a specific case of {General}")]},
    "part_of": {"name": "Part of", "description": "A whole and one of its parts.",
                "roles": [role("Whole", "up", "#2F3A2E", "is made partly of {Part}"),
                          role("Part", "down", "#7F8E70", "is part of {Whole}")]},
    "causation": {"name": "Causation", "description": "One thing brings about another.",
                  "roles": [role("Cause", "side", "#6B7A3E", "led to {Effect}"),
                            role("Effect", "side", "#3F4A2C", "came out of {Cause}")]},
    "precedence": {"name": "Precedence", "description": "One thing came before another.",
                   "roles": [role("Before", "side", "#8C8473", "came before {After}"),
                             role("After", "side", "#5A554A", "came after {Before}")]},
    "evidence": {"name": "Evidence", "description": "Something that supports a claim.",
                 "roles": [role("Evidence", "side", "#4F6D86", "supports {Claim}"),
                           role("Claim", "side", "#1E1F1C", "is supported by {Evidence}")]},
    "objection": {"name": "Objection", "description": "Something that argues against a claim.",
                  "roles": [role("Objection", "side", "#A4542F", "argues against {Claim}"),
                            role("Claim", "side", "#1E1F1C", "is challenged by {Objection}")]},
    "example": {"name": "Example", "description": "A concept and an instance of it.",
                "roles": [role("Concept", "up", "#6E5440", "is illustrated by {Example}"),
                          role("Example", "down", "#B89C7A", "is an example of {Concept}")]},
    "jump": {"name": "Jump", "description": "These are related; no further meaning given.",
             "roles": [role("Related", "side", "#7D8A93", "relates to {Related}")]},
    "review": {"name": "Review", "description": "Someone judges a submission at a venue.",
               "roles": [role("Reviewer", "side", "#6C6478", "reviewed {Submission}"),
                         role("Submission", "side", "#1E1F1C", "was reviewed by {Reviewer} at {Venue}: {Verdict}"),
                         role("Venue", "side", "#7D8A93", "hosted the review of {Submission}", core=False),
                         role("Verdict", "side", "#5A554A", "was the verdict on {Submission}"),
                         role("Reason", "side", "#A07F5B", "was the reason {Submission} got its verdict"),
                         role("Review text", "side", "#8C8473", "is the written review of {Submission}")]},
    "commerce": {"name": "Commercial transfer", "description": "Goods change hands for money.",
                 "roles": [role("Buyer", "side", "#4F6D86", "bought {Goods} from {Seller}"),
                           role("Seller", "side", "#A4542F", "sold {Goods} to {Buyer}"),
                           role("Goods", "side", "#5E6B4E", "was sold by {Seller} to {Buyer}"),
                           role("Money", "side", "#A07F5B", "paid for {Goods}", core=False)]},
}
for fid, f in FRAMES.items():
    f["id"], f["builtin"] = fid, True
