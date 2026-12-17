"""m4adm.package's exit codes: the AI service maps them to responses without reading stderr."""
from m4adm import package


def test_wrong_command_line_is_a_usage_error_not_a_rejected_input(capsys):
    assert package.main(["only-one-arg"]) == package.EXIT_USAGE
    assert "usage:" in capsys.readouterr().err


def test_running_out_of_memory_exits_too_big_with_the_shared_message(tmp_path, monkeypatch, capsys):
    settings_file = tmp_path / "settings.json"
    settings_file.write_text("{}", encoding="utf-8")
    monkeypatch.setattr(package, "parse_settings", lambda text: object())

    def exhaust(*_args):
        raise MemoryError

    monkeypatch.setattr(package, "build_package", exhaust)
    assert package.main([str(tmp_path / "plan.dxf"), str(settings_file), str(tmp_path / "out.zip")]) == package.EXIT_TOO_BIG
    assert capsys.readouterr().err.strip() == package.TOO_BIG_MESSAGE


def test_rejected_input_exits_rejected_with_its_message(tmp_path, monkeypatch, capsys):
    settings_file = tmp_path / "settings.json"
    settings_file.write_text("{}", encoding="utf-8")

    def reject(_text):
        raise package.InputRejected("Settings are invalid: profile is required")

    monkeypatch.setattr(package, "parse_settings", reject)
    assert package.main([str(tmp_path / "plan.dxf"), str(settings_file), str(tmp_path / "out.zip")]) == package.EXIT_REJECTED
    assert "profile is required" in capsys.readouterr().err
