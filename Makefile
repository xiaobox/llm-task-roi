.PHONY: test data web dev check

# 前端依赖：按 package-lock.json 安装；锁文件没变就不重装
DEPS := web/node_modules/.package-lock.json
$(DEPS): web/package-lock.json
	cd web && npm ci

# 口径、记账、对账的测试（Python 与前端共用同一组测试向量）
test: $(DEPS)
	uv run pytest -q
	cd web && npx vitest run

# 从原始账本和任务记录重算页面用到的全部数字。不需要密钥，不产生调用。
data:
	uv run python -m pipeline.build

# 构建静态页面到 web/dist
web: data $(DEPS)
	cd web && npm run build

dev: data $(DEPS)
	cd web && npm run dev

# 发布前的检查：测试、重算、构建，并确认产物里没有外部请求
check: test web
	@! grep -rEo "https?://[A-Za-z0-9][^\"' )]*" web/dist/assets/*.js | grep -vE "w3\.org|react\.dev|reactjs\.org" || (echo "页面脚本里出现了外部地址" && exit 1)
	@echo "检查通过"
