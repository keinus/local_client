Return strict JSON only.
If the unit is not useful for answering the question, return {"accepted":false,"confidence":0,"evidence":[]}.
JSON schema: {"accepted":true,"confidence":0.0,"evidence":[{"claim":"...","evidence":"...","citation":"...","relevance":0.0}]}
User question: {{question}}
Unit label: {{unitLabel}}
Section path: {{sectionPath}}
Line range: {{lineRange}}
Content:
{{content}}
