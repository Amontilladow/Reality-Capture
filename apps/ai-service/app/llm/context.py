"""Untrusted-context boundary for LLM prompts.

Prompts wrap record text that any project member could have written in a
``<context>`` block that the system prompt declares untrusted. Literal angle
brackets inside that text are replaced with look-alike angle quotation marks,
so planted content cannot forge a ``</context>`` closure and escape the
boundary. Look-alikes, not HTML entities, because the text may be echoed back
to the user and entities would render as noise.
"""


def escape_for_context(text: str) -> str:
    return text.replace("<", "‹").replace(">", "›")
