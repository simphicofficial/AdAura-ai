"""Real worker processes on fixture answers, whatever models ``api/.env`` names."""

from adaura.domain.ai_models import FIXTURE, AiJob

FIXTURE_AI = {"ADAURA_AI_PROVIDER": FIXTURE.provider,
              **{f"ADAURA_{job.setting.upper()}": FIXTURE.provider for job in AiJob}}
