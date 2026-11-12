"""GeminiProvider: gọi mô hình ngôn ngữ qua Google AI Studio (Gemini API).

Cùng giao diện với `llm_provider` để tầng gọi (`services.py`) không phải biết
đang dùng nhà cung cấp nào.

Nguyên tắc:
- Tùy chọn: không có khóa API hoặc lỗi mạng thì trả None để nơi gọi dùng câu mẫu (fallback).
- Chỉ diễn đạt lại / trả lời từ evidence và đoạn tài liệu; KHÔNG gửi dữ liệu cá nhân chủ nuôi.
- Chỉ dùng thư viện chuẩn (urllib), không thêm dependency.

Cấu hình trong `config/settings.py` (hoặc backend/.env):
- GEMINI_API_KEY: khóa lấy tại https://aistudio.google.com/apikey
- GEMINI_MODELS: danh sách model, thử lần lượt (phân tách bằng dấu phẩy)
- GEMINI_TIMEOUT: giây
"""
import json
import logging
import urllib.error
import urllib.request

from django.conf import settings

from .llm_types import LlmResult

logger = logging.getLogger(__name__)

GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'


def is_enabled():
    return bool(getattr(settings, 'GEMINI_API_KEY', ''))


def _to_contents(messages):
    """Chuyển messages kiểu OpenAI sang `contents` + `system_instruction` của Gemini."""
    system_parts = []
    contents = []
    for message in messages:
        role = message.get('role')
        text = message.get('content', '')
        if role == 'system':
            system_parts.append(text)
        else:
            contents.append({
                'role': 'model' if role == 'assistant' else 'user',
                'parts': [{'text': text}],
            })
    return contents, '\n\n'.join(system_parts)


def complete(messages, max_tokens=500, temperature=0.4):
    """Gọi lần lượt các model trong GEMINI_MODELS. Trả LlmResult hoặc None nếu tắt/lỗi."""
    if not is_enabled():
        return None

    contents, system_instruction = _to_contents(messages)

    for model in settings.GEMINI_MODELS:
        payload = {
            'contents': contents,
            'generationConfig': {
                'maxOutputTokens': max_tokens,
                'temperature': temperature,
            },
        }
        if system_instruction:
            payload['system_instruction'] = {'parts': [{'text': system_instruction}]}

        req = urllib.request.Request(
            GEMINI_URL.format(model=model),
            data=json.dumps(payload).encode('utf-8'),
            headers={
                'x-goog-api-key': settings.GEMINI_API_KEY,
                'Content-Type': 'application/json',
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=settings.GEMINI_TIMEOUT) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            candidate = (data.get('candidates') or [{}])[0]
            parts = candidate.get('content', {}).get('parts', [])
            text = ''.join(part.get('text', '') for part in parts).strip()
            if text:
                return LlmResult(text=text, model=model)
            logger.warning('Gemini model %s trả nội dung rỗng (%s)', model, candidate.get('finishReason'))
        except urllib.error.HTTPError as e:
            logger.warning('Gemini model %s lỗi HTTP %s', model, e.code)
            # Khóa sai / không có quyền -> không thử model khác
            if e.code in (400, 401, 403):
                break
        except Exception as e:  # mạng, timeout, JSON sai... -> thử model kế tiếp
            logger.warning('Gemini model %s lỗi: %s', model, e)
            err_str = str(e)
            if '11001' in err_str or 'getaddrinfo failed' in err_str or 'Name or service not known' in err_str:
                break
    return None
