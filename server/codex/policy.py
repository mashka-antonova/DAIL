"""Validate the CLI contract, session isolation, ChatGPT identity and usage allowance."""

import json


class Unavailable(Exception):
    """Only these public codes may reach the UI."""


def require(ok, code="isolation"):
    if not ok:
        raise Unavailable(code)


def validate_schema(folder, *, login_only=False):
    def read(name):
        path = next(folder.rglob(name + ".json"), None)
        require(path is not None, "cli_version")
        return json.loads(path.read_bytes())

    methods = {
        name
        for option in read("ClientRequest")["oneOf"]
        for name in option.get("properties", {}).get("method", {}).get("enum", [])
    }
    if login_only:
        require({"account/login/start", "account/login/cancel"} <= methods, "cli_version")
        for item, keys in (
            ("LoginAccountParams", {"type"}),
            ("LoginAccountResponse", {"type", "loginId", "verificationUrl", "userCode"}),
        ):
            require(
                any(
                    "chatgptDeviceCode" in option["properties"]["type"].get("enum", [])
                    and keys <= set(option["properties"])
                    for option in read(item)["oneOf"]
                ),
                "cli_version",
            )
    require(
        {
            "initialize",
            "account/read",
            "account/rateLimits/read",
            "modelProvider/list",
            "model/list",
            "config/read",
            "thread/start",
            "turn/start",
            "turn/interrupt",
        }
        <= methods,
        "cli_version",
    )
    for item, names in [
        (
            "ThreadStartParams",
            {
                "ephemeral",
                "model",
                "isolatedDynamicTools",
                "baseInstructions",
                "developerInstructions",
                "dynamicTools",
                "environments",
                "allowProviderModelFallback",
            },
        ),
        (
            "ThreadStartResponse",
            {"modelProvider", "sandbox", "isolatedDynamicTools", "instructionSources"},
        ),
        ("TurnStartParams", {"outputSchema", "environments", "effort"}),
        ("GetAccountRateLimitsResponse", {"ordinaryUsageAllowed", "rateLimits"}),
    ]:
        require(names <= set(read(item)["properties"]), "cli_version")


def account_identity(result):
    account = result.get("account")
    require(account, "login")
    require(account.get("type") == "chatgpt" and result.get("requiresOpenaiAuth") is True, "auth")
    # Compare in memory only. Do not write emails, IDs, workspace names or tokens to logs.
    ident = result.get("userId") or account.get("email")
    require(ident and account.get("planType") not in (None, "unknown"), "auth")
    return (ident, account.get("workspaceName"), account["planType"])


def verify_configuration(config, providers, *, login_only=False):
    require(
        config.get("model_provider") in (None, "openai")
        and not config.get("openai_base_url")
        and config.get("chatgpt_base_url", "").rstrip("/") == "https://chatgpt.com/backend-api"
        and not (config.get("model_providers") or {}).get("openai")
        and providers.get("defaultProviderId") == "openai",
        "provider",
    )
    source = next((x for x in providers.get("data", []) if x.get("id") == "openai"), {})
    require(
        source.get("settings") == {"type": "openai"}
        and not source.get("baseUrl")
        and source.get("canEdit") is False,
        "provider",
    )
    features = config.get("features", {})
    method = config.get("forced_login_method")
    require(method == "chatgpt" or (login_only and method is None))
    require(config.get("web_search") == "disabled" and config.get("sandbox_mode") == "read-only")
    require(
        all(
            features.get(k) is False
            for k in (
                "hooks",
                "shell_tool",
                "shell_snapshot",
                "view_image",
                "apps",
                "plugins",
                "multi_agent",
                "memories",
                "remote_control",
                "remote_plugin",
                "tool_suggest",
            )
        )
    )
    require(features.get("code_mode", {}).get("enabled") is False)
    require(config.get("notify") in (None, []), "isolation_notify")
    require(not features.get("chatgpt_account_switching"))
    require(
        not any(
            config.get(k)
            for k in ("instructions", "developer_instructions", "model_instructions_file")
        ),
        "isolation_instructions",
    )
    servers = config.get("mcp_servers")
    require(
        isinstance(servers, dict)
        and all(isinstance(v, dict) and v.get("enabled") is False for v in servers.values()),
        "isolation_mcp",
    )


def windows(snapshot):
    result = []
    for k in ("primary", "secondary"):
        w = snapshot.get(k)
        if w is None:
            continue
        used = w.get("usedPercent")
        require(type(used) is int and 0 <= used <= 100, "quota_unknown")
        reset = w.get("resetsAt")
        result.append(
            {
                "remaining": 100 - used,
                "resetsAt": reset if type(reset) is int and 0 < reset < 32503680000 else None,
            }
        )
    require(result, "quota_unknown")
    return result


def verify_quota(response, model, info):
    primary = response.get("rateLimits") or {}
    snapshots = [primary]
    for key, bucket in (response.get("rateLimitsByLimitId") or {}).items():
        if (
            key in ("codex", model, primary.get("limitId"))
            or bucket.get("normalModelSlug") == model
        ) and bucket not in snapshots:
            snapshots.append(bucket)
    items = [w for s in snapshots for w in windows(s)]
    info["windows"] = items
    require(
        response.get("ordinaryUsageAllowed") is not False
        and all(w["remaining"] > 0 for w in items)
        and not any(
            s.get("spendControlReached") or s.get("rateLimitReachedType") for s in snapshots
        ),
        "quota_empty",
    )
    # The CLI explicitly forbids inferring ordinary usage from percentages alone.
    require(response.get("ordinaryUsageAllowed") is True, "quota_unknown")
    info["quota"] = True
