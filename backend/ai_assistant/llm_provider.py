"""LlmProvider: cổng chung gọi mô hình ngôn ngữ, chọn nhà cung cấp theo cấu hình.

Nhà cung cấp hỗ trợ:
- OpenRouter (mã nguồn tại file này) - OPENROUTER_API_KEY
- Google AI Studio / Gemini (`gemini_provider.py`) - GEMINI_API_KEY

Chọn bằng `AI_PROVIDER` trong config/settings.py hoặc backend/.env:
- `auto` (mặc định): thử OpenRouter trước, rồi Gemini, bên nào có khóa thì dùng.
- `openrouter` / `gemini`: chỉ dùng đúng nhà cung cấp đó.

Nguyên tắc:
- Tùy chọn: không có khóa API hoặc lỗi mạng thì trả None để nơi gọi dùng câu mẫu (fallback).
- Chỉ diễn đạt lại / trả lời từ evidence và đoạn tài liệu; KHÔNG gửi dữ liệu cá nhân chủ nuôi.
- Chỉ dùng thư viện chuẩn (urllib), không thêm dependency.
"""
import json
import logging
import urllib.error
import urllib.request

from django.conf import settings

from . import gemini_provider
from .llm_types import LlmResult

logger = logging.getLogger(__name__)

OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

__all__ = ['LlmResult', 'complete', 'is_enabled']


def _provider_order():
    """Danh sách nhà cung cấp sẽ thử, theo thứ tự ưu tiên."""
    name = (getattr(settings, 'AI_PROVIDER', 'auto') or 'auto').strip().lower()
    if name in ('openrouter', 'gemini'):
        return [name]
    return ['openrouter', 'gemini']


def _provider_enabled(name):
    if name == 'gemini':
        return gemini_provider.is_enabled()
    return bool(getattr(settings, 'OPENROUTER_API_KEY', ''))


def is_enabled():
    """True nếu có ít nhất một nhà cung cấp được chọn đã cấu hình khóa."""
    return any(_provider_enabled(name) for name in _provider_order())


def _complete_openrouter(messages, max_tokens=500, temperature=0.4):
    """Gọi lần lượt các model trong OPENROUTER_MODELS. Trả LlmResult hoặc None nếu lỗi."""
    for model in settings.OPENROUTER_MODELS:
        payload = json.dumps({
            'model': model,
            'messages': messages,
            'max_tokens': max_tokens,
            'temperature': temperature,
        }).encode('utf-8')
        req = urllib.request.Request(
            OPENROUTER_URL,
            data=payload,
            headers={
                'Authorization': f'Bearer {settings.OPENROUTER_API_KEY}',
                'Content-Type': 'application/json',
                'HTTP-Referer': 'http://localhost:5173',
                'X-Title': 'Pet Spa AI',
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=settings.OPENROUTER_TIMEOUT) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            msg = data.get('choices', [{}])[0].get('message', {})
            text = (msg.get('content') or msg.get('reasoning') or '').strip()
            if '<think>' in text and '</think>' in text:
                import re
                text = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL).strip()
            if text:
                return LlmResult(text=text, model=model)
            logger.warning('OpenRouter model %s trả nội dung rỗng', model)
        except urllib.error.HTTPError as e:
            logger.warning('OpenRouter model %s lỗi HTTP %s', model, e.code)
            if e.code in (401, 402, 403):
                break
        except Exception as e:  # mạng, timeout, JSON sai... -> thử model kế tiếp
            logger.warning('OpenRouter model %s lỗi: %s', model, e)
            err_str = str(e)
            if '11001' in err_str or 'getaddrinfo failed' in err_str or 'Name or service not known' in err_str:
                break
    return None


def complete(messages, max_tokens=500, temperature=0.4):
    """Gọi lần lượt các nhà cung cấp đã cấu hình. Trả LlmResult hoặc None nếu tắt/lỗi."""
    for name in _provider_order():
        if not _provider_enabled(name):
            continue
        if name == 'gemini':
            result = gemini_provider.complete(messages, max_tokens=max_tokens, temperature=temperature)
        else:
            result = _complete_openrouter(messages, max_tokens=max_tokens, temperature=temperature)
        if result:
            return result
    return None
