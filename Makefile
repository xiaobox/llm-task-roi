.PHONY: test data web dev check

# 口径、记账、对账的测试（Python 与前端共用同一组测试向量）
test:
	uv run pytest -q
	cd web && npx vitest run

# 从原始账本和任务记录重算页面用到的全部数字。不需要密钥，不产生调用。
data:
	uv run python -m pipeline.build

# 构建静态页面到 web/dist
web: data
	cd web && npm ci && npm run build

dev: data
	cd web && npm run dev

# 发布前的检查：测试、重算、构建，并确认产物里没有外部请求
check: test web
	@! grep -rEo "https?://[^\"' )]+" web/dist/assets/*.js | grep -vE "w3\.org|react\.dev|reactjs\.org|github\.com/xiaobox" || (echo "页面脚本里出现了外部地址" && exit 1)
	@echo "检查通过"
