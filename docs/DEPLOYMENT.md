# 公開試玩站部署

公開網址：https://youareafish-playtest.onrender.com/

## 日常流程

1. 完成修改，檢查差異並執行相關驗證。
2. 將完成的修改 commit，push 到 `deploy/web-playtest`。
3. GitHub Actions 的 `Playtest checks / verify` 自動執行完整測試、型別檢查、前後端建置、Docker 建置與容器健康檢查。
4. Render 的 `After CI Checks Pass` 偵測到同一 commit 的檢查通過後，自動建置並部署。
5. 確認 Render 顯示該 commit 為 `Live`，再檢查公開站。正常更新不需要手動按部署。

測試或建置失敗時先修正再推送，不以手動部署略過驗證。GitHub Actions 只需要 `contents: read`，此流程不需要在程式碼或 Actions secret 放置 Render API key／Deploy Hook。

## 分支與設定

- 部署分支：`deploy/web-playtest`。`master` 也會跑 CI，但不是目前公開站的部署來源。
- Render 服務：`youareafish-playtest`，Free、Singapore，單一 Docker 服務。
- `render.yaml`：`autoDeployTrigger: checksPass`；Dashboard 的 Auto-Deploy 亦須設定為 **After CI Checks Pass**。
- 現有服務由 Dashboard 建立，並非 Blueprint 管理；修改 YAML 不會單獨同步既有服務的 Dashboard 設定。
- 原生自動部署需要 Render 的 Git provider 連結。若重新建立服務，不要只貼 Public Git Repository URL，應使用連結的 GitHub repository。
- 需要部署的 commit 不可加 `[skip ci]`。純文件且不需上線時，可以使用 `[skip ci] [skip render]`；不要把這類 commit 的未部署視為故障。

## 查看結果

- [GitHub Actions](https://github.com/hoyichungg/youareafish/actions)：查看 `Playtest checks` 的相同 commit 是否成功。
- [Render Deploys](https://dashboard.render.com/web/srv-dc9699nlk1mc73duh7b0/deploys)：查看是否由自動觸發，且版本已為 `Live`。
- [服務健康狀態](https://youareafish-playtest.onrender.com/health)：確認 `status` 為 `ok`，`players` 為所有海域已加入的連線玩家總數。

免費試玩服務仍可能休眠；更新或重啟後會重置伺服器記憶體內的房間與玩家進度。

參考：[Render 自動部署與 CI 整合](https://render.com/docs/deploys#automatic-deploys)。

## 首次自動部署驗證（2026-12-04）

- 推送版本：`be52af67bf7d6ea2545157d0101e82943ed34ac6`。
- [GitHub Actions #4](https://github.com/hoyichungg/youareafish/actions/runs/47299633179) 於台灣時間 **16:43:14** 完成；492 項測試全數通過，0 失敗、0 跳過，型別、前後端、Docker 與非 root 容器健康檢查皆成功。
- [Render 部署紀錄](https://dashboard.render.com/web/srv-dc9699nlk1mc73duh7b0/deploys/dep-dc97q9lg1s2s73aah4qg) 顯示同一版本於 **16:43:18** 由 **Auto-Deploy** 觸發，耗時 34.2 秒，結果 **Deploy succeeded / Live**。沒有使用 Manual Deploy 或 Deploy Hook 觸發這次發布。
- 發布後公開 `/health` 回傳 `status: ok`，確認服務正常。前述「push → CI 成功 → 自動部署」已有完整實際紀錄，不只是設定檔宣告。
