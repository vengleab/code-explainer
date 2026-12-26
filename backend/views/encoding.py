"""Encode rendered frames as a GIF or an interactive frame payload."""
import base64
import io


def encode_gif(frames, durations):
    """Encode rendered frames into an animated GIF (bytes)."""
    buffer = io.BytesIO()
    frames[0].save(buffer, format="GIF", save_all=True, append_images=frames[1:],
                   duration=durations, loop=0, disposal=2, optimize=True)
    return buffer.getvalue()


# Serverless responses are size-capped (~4.5MB on Vercel), but local and standard
# API payloads can support full multi-step interactive trace scrubbers.
FRAMES_BYTES_LIMIT = 10_000_000


def build_json_payload(frames, durations):
    """Package frames for the interactive stepper, dropping them if oversized."""
    gif_bytes = encode_gif(frames, durations)
    frames_b64, total_bytes = [], 0
    for frame in frames:
        frame_buffer = io.BytesIO()
        frame.save(frame_buffer, format="PNG", optimize=True)
        frame_bytes = frame_buffer.getvalue()
        total_bytes += len(frame_bytes)
        if total_bytes > FRAMES_BYTES_LIMIT:
            frames_b64 = None
            break
        frames_b64.append("data:image/png;base64," + base64.b64encode(frame_bytes).decode())
    return {"gif": base64.b64encode(gif_bytes).decode(), "frames": frames_b64, "durations": durations}
