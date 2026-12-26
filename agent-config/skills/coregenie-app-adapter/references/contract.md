请按 CoreGenie 应用中心的契约开发可直接上传的项目。先给出文件清单，再实现和测试，最后交付 ZIP。把 coregenie.json 放在包根目录，遵循附带的 JSON Schema。所有路径均相对于包根目录，使用正斜杠。不要包含账号、密钥、虚拟环境或 node_modules。

- static 提交浏览器可直接运行的文件。Vue、React 先构建。publicDir 指向含 index.html 的公开目录，包根目录写 "."。
- python-job 用 entry 指定模块和函数，如 main:run。前端 POST /api/run，传 JSON 对象。函数接收一个参数，返回可序列化值或 bytes，返回 bytes 时用 filename 设置下载名。
- python-web 用 entry 指定 Flask 或 FastAPI 实例，如 main:app。也可指定自行启动 HTTP 服务的入口脚本 main.py，读取 PORT 环境变量，在 127.0.0.1 监听 port，禁用调试和重载。页面通过同源绝对路径访问 GET 或 POST 接口。支持表单和 multipart 上传。直接返回文件内容及 Content-Disposition，不依赖后续请求下载临时文件。
- 两种 Python 应用都要有独立的公开目录（如 static），只放网页及资源。根目录 requirements.txt 每行一个预装包及可选版本条件。Python 3.12 支持 Flask、FastAPI、uvicorn、python-multipart、python-pptx、python-docx、openpyxl、Pillow、pandas 等。不能联网安装依赖或调用 Windows Office。后端每次请求独立启动，2 CPU，当前部署内存 4 GB，超时 60 秒，临时盘 512 MB，单次输入输出分别不超过 12 MB。只在临时目录写入。tests 至少包含一次业务调用，填写 method、path 和可选 json。生成 PPTX 时加 "pptx":true。测试只用合成数据，需返回 2xx。
- 浏览器页面可引入 <script src="/_cg/sdk.js"></script> 使用数据和附件服务，保留 /_cg/ 路径。不要把凭据写入页面。用 cg.files.upload(file) 保存长期附件，数据按记录带版本更新。请测试上传、下载、空输入和多人修改冲突。
- 需要平台模型时，在 coregenie.json 中设置 "llm":true。Python 使用 os.environ["LLM_API_KEY"]、os.environ["LLM_BASE_URL"] 和 os.environ["LLM_MODEL"]。也提供对应的 OPENAI_ 前缀变量。已预装 openai 1.x 和 python-dotenv。用 OpenAI(api_key=..., base_url=...).chat.completions.create(model=..., messages=...)，支持非流式文本对话。不要覆盖注入的变量、硬编码模型服务地址或输出密钥。网页使用 await cg.llm.chat("要处理的文字") 直接得到文本。不要把 .env 打进 ZIP。导入和发布测试也会使用平台模型额度，请用简短的合成数据。
