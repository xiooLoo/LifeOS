# 默认占位（不含任何凭据）：本地/默认部署下不注入上游 Authorization，
# 浏览器访问 /jianwei/ 时按见微原生 Basic 认证提示输入口令。
# NAS/生产部署可在部署目录提供同名文件并以只读方式挂载覆盖本文件，写入：
#   proxy_set_header Authorization "Basic <base64(admin:见微口令)>";
# 真实凭据只存放在部署目录（不入库、不提交）。
