"""Kiểu dữ liệu dùng chung cho các LlmProvider (OpenRouter, Google AI Studio...)."""
from dataclasses import dataclass


@dataclass
class LlmResult:
    text: str
    model: str
