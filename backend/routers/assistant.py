import logging
import traceback
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from backend.services.assistant_service import AssistantService
from backend.services.auth_service import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Assistant"])
assistant_service = AssistantService()


class AssistantChatRequest(BaseModel):
    message: str
    session_id: Optional[str] = None
    current_page: str = "dashboard"
    context_job_id: Optional[str] = None


@router.post("/api/assistant/chat")
async def assistant_chat(
    req: AssistantChatRequest,
    current_user: dict = Depends(get_current_user),
):
    """Stream Flux Assistant responses via SSE with workspace migration context."""
    msg = (req.message or "").strip()
    if not msg:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    org_id = current_user.get("org_id")

    try:
        async def event_stream():
            try:
                async for chunk in assistant_service.get_chat_response(
                    message=msg,
                    session_id=req.session_id,
                    current_page=req.current_page,
                    context_job_id=req.context_job_id,
                    org_id=org_id,
                ):
                    yield chunk
            except Exception as stream_err:
                logger.exception("Error while streaming assistant response: %s", stream_err)
                traceback.print_exc()
                import json
                err_payload = {
                    "type": "error",
                    "content": f"Assistant stream error ({type(stream_err).__name__}): {stream_err}",
                }
                yield f"data: {json.dumps(err_payload)}\n\n"

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Assistant endpoint failed: %s", e)
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=f"Assistant failed ({type(e).__name__}): {str(e)}",
        )
