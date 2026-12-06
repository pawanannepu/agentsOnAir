"""Workspace file listing through a symlinked workspace path (macOS /var)."""

import os

import pytest

from app.infrastructure.sandbox.docker_sandbox import DockerSandboxSession
from app.infrastructure.sandbox.mock_sandbox import MockSandboxSession


@pytest.mark.asyncio
@pytest.mark.parametrize("session_cls", [DockerSandboxSession, MockSandboxSession])
async def test_list_files_is_relative_when_workspace_path_is_a_symlink(
    tmp_path, session_cls
):
    real_dir = tmp_path / "real"
    (real_dir / "src").mkdir(parents=True)
    (real_dir / "package.json").write_text('{"scripts": {"test": "node --test"}}')
    (real_dir / "src" / "cart.js").write_text("export {};\n")
    link = tmp_path / "link"
    os.symlink(real_dir, link)

    session = session_cls("probe", str(link))
    try:
        assert await session.list_files(".") == ["package.json", "src/cart.js"]
        assert "node --test" in await session.read_file("package.json")
    finally:
        await session.terminate()
