# 海域探索與生態取捨

這次內容以「看懂環境 → 選擇對手 → 咬擊並取得食物 → 成長 → 冒險到新水層」為主要循環。危險要能事先辨識，失敗要能理解原因；深處的回報包含新獵物、不同的生態與海底景觀。

## 海域與成長

水平範圍為 32,000 × 21,000 遊戲單位，較原版增加 100 倍面積。近岸淺灘與岩礁位於西側，往東依序變成陸棚、陸坡、海山、深淵平原和東側海溝，最深接近 8,000 m。伺服器與畫面使用 `shared/ecology.ts` 的同一條海床函式，底棲動物貼著海床；海床與岩礁不隨獵物被吃掉而消失。

所有成長階段都可以前往任何水層，沒有體型或成長點數的下潛門檻。實際可達位置只受當地海床、整條魚的碰撞空間與世界底界限制；淺灘仍須沿陸坡往外海游，不能穿過海底。成長點 0／12／32／65／120 保留體型、咬擊與海面能力的進程。

下潛的風險來自附近生物：小魚可以自行進入深海，卻可能被體型懸殊的掠食者一擊擊敗；深度本身不扣血、不觸發死亡，也不把玩家推回淺層。玩家魚為虛構角色，自由下潛與通用進食是遊戲規則，並不表示真實魚類都能適應任何水壓或食物。

海域分成近岸淺海 0–60 m、透光海域 60–200 m、暮光帶 200–1,000 m、午夜帶 1,000–4,000 m、深淵帶 4,000–6,000 m，以及超深淵海溝 6,000–8,000 m。前兩層合屬透光層；暮光帶光線很弱，1,000 m 以下沒有陽光。本作移除深處的海草與日照效果，並以自動調整的近距離輔助視野維持可玩性。[NOAA 海洋光照分層](https://oceanservice.noaa.gov/facts/light_travel.html)

### 深海視野與生物發光

下潛時近距視野會逐漸適應，不需要額外按鍵、裝備或成長門檻。自己的魚、附近生物與近處海床保留可辨認輪廓，遠處仍隱入黑暗；即使在沒有發光生物的海溝也能正常操作。這是提供給玩家的顯示輔助，不代表真實魚類能在完全無光的水域看見一切，也不改變伺服器的捕食、視線、墨霧與傷害判定。

生物的光集中在各自的器官：燈籠魚兩側與腹部的光點、深海蝦腹面的小光器，以及鮟鱇魚釣竿末端的誘餌。它們讓黑暗中的遭遇更容易辨識，但發光並不代表安全，鮟鱇魚仍會按原規則捕食。光點和柔光會隨距離變淡，受墨霧與地形遮擋；不把普通魚、鯨魚或整片海床改成發光體，也不改變物種原有水層。

本作共為燈籠魚、中層深海蝦、深海鮟鱇、太平洋蝰魚、深海龍魚與吸血烏賊六種目錄項目提供局部光器。蝰魚與龍魚保留側腹光器及各自外形；吸血烏賊原先後部常亮的光點改為受威脅時閃亮的八個腕尖，隨腕部動作移動。受威脅的判定與閃光時長仍屬遊戲表現。[MBARI 蝰魚](https://www.mbari.org/animal/pacific-viperfish/)、[龍魚](https://www.mbari.org/animal/dragonfish/)、[Monterey Bay Aquarium 吸血烏賊](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/vampire-squid)

燈籠魚的側腹發光器、深海蝦的腹面反照明，以及鮟鱇的發光誘餌都有生態依據；視覺亮度、柔光大小和可辨距離則是遊戲調整。海洋生物發光多偏藍或藍綠色，各物種的用途不同。[Monterey Bay Aquarium 燈籠魚](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/northern-lampfish)、[中層深海蝦](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/midwater-shrimp)、[MBARI 鮟鱇誘餌](https://www.mbari.org/news/amazing-black-sea-devil-anglerfish-observed-in-monterey-bay/)、[NOAA 生物發光](https://oceanexplorer.noaa.gov/ocean-fact/bioluminescence/)

垂直旅程經過壓縮：內部深度 0–600 對應 0–60 m、600–1,200 對應 60–200 m、1,200–9,000 對應 200–8,000 m。這讓玩家在一次遊玩內能體驗不同環境；並非真實距離、速度與水壓模擬。地圖是不同海洋棲地的虛構濃縮拼圖，不宣稱所有列出的物種共存於某個真實海灣。

## 生物差異

共用物種資料目前有 70 筆，部分採單一物種、部分採生物類群。`minDepth/maxDepth` 是**本作選用的棲地範圍**，不是每種生物完整的天然分布。物種資料附來源，畫面與伺服器共同使用。

- 近岸鯷魚、沙丁魚採群游；小蝦提供新生魚的基本食物。蝙蝠海星位於海床，不在水中漂浮。沿岸魚群是海洋食物網的重要部分；蝙蝠海星會拾食海底的動植物與殘骸。[Monterey Bay Aquarium 沿岸生態](https://www.montereybayaquarium.org/animals-the-ocean/ecosystems/coastal-waters)、[海藻林生物卡](https://www.montereybayaquarium.org/globalassets/mba/pdf/education/activities/critter-cards/aquarium-crittercards-kelp-forest.pdf)
- 燈籠魚與磷蝦白天較深，夜間往淺水遷移；本作以連續移動呈現，不能在換時段時瞬移。燈籠魚有發光器，玩家可隨日夜在不同水層遇到牠們。[MBARI 垂直遷移研究](https://www.mbari.org/news/running-the-gauntlet-deep-sea-animals-face-multiple-dangers-in-their-daily-migration/)、[Northern lampfish](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/northern-lampfish)
- 玻璃魷魚具有透明身體，生活在中層水域；中層深海蝦以腹部發光降低輪廓。本作讓牠們在暮光帶成為不同外形、不同大小的獵物。[MBARI 玻璃魷魚](https://www.mbari.org/animal/glass-squid/)、[中層深海蝦](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/midwater-shrimp)
- 吸血烏賊主要吃海洋雪，並不追逐玩家；選用 600–900 m 的棲地，玩家可接近觀看。本作可以攻擊並取得肉塊；這是遊戲規則，不代表虛構玩家魚的真實食性。[MBARI 吸血烏賊](https://www.mbari.org/animal/vampire-squid/)
- 深海鮟鱇以發光誘餌和近距離伏擊為特色，不再出現在約 50 m 的淺海追逐小魚。研究資料的深度範圍為 300–4,000 m，本作選取其中 350–1,800 m。[MBARI 深海鮟鱇](https://www.mbari.org/animal/deep-sea-anglerfish/)
- 午夜帶的小型深海魷魚以 Bathyteuthis 類群為參考；更深處的大鰭魷魚有細長觸腕，玩家可在深海旅程中遇見並挑戰。[MBARI 深海小魷魚](https://www.mbari.org/animal/deep-sea-squid/)、[大鰭魷魚](https://www.mbari.org/animal/bigfin-squid/)

新增的沿岸動物包括小丑魚、藍倒吊、蝴蝶魚、鸚哥魚、清潔隆頭魚、海馬、裸胸鱔、刺龍蝦與海膽；開放水域加入鮪魚、鬼頭刀、劍旗魚、翻車魚、鰩魚、海龜及鯨類。外形依辨識特徵區分：海馬直立捲尾、鰩魚展開胸鰭、海龜有甲殼和鰭肢、鯨魚尾鰭水平擺動。海膽與海豬緩慢貼底移動，不能沿用一般魚的快速逃跑。

### 大型遭遇與更深水層

- 大王魷魚安排在 500–1,000 m，使用八條腕與兩條更長的捕食觸腕。遭攻擊會短暫噴射逃離，之後恢復，避免每次受擊無限延長逃跑。[Smithsonian 大王魷魚](https://ocean.si.edu/ocean-life/invertebrates/giant-squid)
- 抹香鯨選用海面至 1,400 m；藍鯨選用海面至 250 m。鯨類和綠蠵龜均連續完成下潛、停留覓食、上浮及海面呼吸，不會瞬移回海面，也不會永遠停在深海。遊戲把每次覓食與呼吸壓縮為 25 秒與 8 秒，這是可見行為的節奏設計，並非實測潛水時間。藍鯨以磷蝦為主要食物，不作主動追殺小魚的巨型敵人。[NOAA 抹香鯨](https://www.fisheries.noaa.gov/species/sperm-whale)、[藍鯨](https://www.fisheries.noaa.gov/species/blue-whale)、[綠蠵龜](https://www.fisheries.noaa.gov/species/green-turtle)
- 午夜帶與深淵加入深海龍魚、三腳魚、小飛象章魚、海豬，以及稀有的巨型幽靈水母和大鰭魷魚。幽靈水母用四條長口腕呈現；三腳魚以延長的腹鰭和尾鰭支撐；小飛象章魚沒有墨囊，因此不沿用礁區章魚噴墨機制。[MBARI 幽靈水母](https://www.mbari.org/animal/giant-phantom-jelly/)、[海豬](https://www.mbari.org/animal/sea-pig/)、[Australian Museum 三腳魚形態](https://australian.museum/learn/animals/fishes/spiderfish-bathypterois-sp/)、[Natural History Museum 小飛象章魚](https://www.nhm.ac.uk/discover/what-is-a-dumbo-octopus.html)
- 6,500–8,000 m 的海溝獅子魚與 6,800–8,000 m 的海溝鉤蝦延續最深處的生命，不在八千公尺安排鯨魚或大王魷魚。「越深越有機會遇見巨物」只在適合該類巨物的水層提高機率；最深處的特色是適應極端環境的小型生物。[NOAA 最深棲魚類](https://oceanexplorer.noaa.gov/ocean-fact/what-is-the-deepest-living-fish/)、[JAMSTEC 海溝鉤蝦研究](https://www.jamstec.go.jp/j/about/press_release/archive/2012/20120816.pdf)

### 大海裡的生物密度

每個海域最多同時保留 180 個生物或肉塊，初始有 75 個普通生物與 5 個捕食者；新生魚附近另提供少量易對付的獵物。每 2 秒輪流檢查各玩家周圍，按當地水深和海床補足生物，生成點放在前進方向較遠處，距所有玩家至少 900 遊戲單位再加生物體型。這使不同水層有可探索的生命，同時避免貼臉出現。

只有遠離所有玩家超過 2,200 單位、最近沒有被攻擊且沒有交互中的生物才可回收；肉塊、追咬目標與正在上浮呼吸的動物保留。全海域稀有個體最多 8 隻，同種最多 2 隻，生成有 60 秒間隔。這些都是多人遊戲的密度與效能規則，不代表現實族群密度。

## 生物之間的食物鏈

海洋 NPC 會依食性、實際體型、距離與水層選擇其他生物，玩家不在附近時也能發生捕食。肉食生物會追獵、短暫蓄勢、真正碰到獵物才造成傷害；獵物察覺追逐後可先避讓，受傷則使用自己的逃跑、防禦或噴墨能力。一次追逐鎖定一個對象，不會同時追 NPC 與玩家，也不會隔著海床或遠距離直接扣血。

| 捕食者 | 本作選用的代表食物 |
| --- | --- |
| 沿岸鯊魚、鮪魚等肉食魚 | 合適體型的魚、魷魚等 |
| 深海鮟鱇、蝰魚、龍魚等 | 同水層可接近的小魚或甲殼類 |
| 抹香鯨 | 魷魚等適合體型的深海獵物 |
| 藍鯨 | 磷蝦 |
| 鯨鯊、蝠鱝 | 小型浮游餌料，依個別食性區分 |
| 翻車魚 | 水母 |

這是目前 70 種目錄中可互動對象的保守食性子集，不是完整自然食譜。未模擬的海藻、微小浮游生物和海洋雪不會被硬改成魚肉；相應生物可以繼續覓食巡游。玩家的通用攻擊與食肉規則仍屬另一套玩法。

本次新增 20 種現生生物。礁區加入黃三角倒吊、角鐮魚、獅子魚、花斑擬鱗魨、豹紋石斑魚、大梭魚與浪人鰺；新海洋鯊魚為大青鯊、紅肉丫髻鮫、虎鯊、尖吻鯖鯊、哥布林鯊與六鰓鯊。另加入萊氏擬烏賊、美洲大赤魷、鸚鵡螺、日本蜘蛛蟹、胸棘鯛、裸蓋魚與鼠尾鱈。遊戲將不同海域的動物合併在同一地圖，所選深度是玩法棲地子集，並非宣稱牠們自然共域。[大梭魚](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/great-barracuda/)、[浪人鰺](https://marinewaters.fish.wa.gov.au/resource/fun-fact-sheet-giant-trevally/)、[胸棘鯛](https://www.afma.gov.au/species/orange-roughy)、[裸蓋魚](https://www.fisheries.noaa.gov/species/sablefish)

新鯊魚有不同追逐速度與輪廓，尖吻鯖鯊擅長快速追逐，哥布林鯊採緩速深水捕食；沒有把所有大魚都做成同一高速單位。哥布林鯊選用 300–1,300 m，六鰓鯊選用 200–2,000 m，不填進海溝。獅子魚與石斑採短程伏擊，大梭魚與浪人鰺有有限追近及突進；黃三角倒吊吃藻，角鐮魚不被改成追魚的獵手。獅子魚的毒棘與食肉中毒不同，此版只模擬捕食和防禦，不新增毒棘注毒系統。[尖吻鯖鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/shortfin-mako/)、[哥布林鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/goblin-shark/)、[六鰓鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/bluntnose-sixgill-shark/)、[獅子魚](https://myfwc.com/wildlifehabitats/profiles/saltwater/lionfish/)

萊氏擬烏賊在淺海，美洲大赤魷在暮光帶；兩者具有八條腕及兩條可伸出的攝食觸腕，也能噴墨撤離。鸚鵡螺是現生有殼頭足類，外殼與多短觸手另行建模，不套用長觸腕及墨汁。日本蜘蛛蟹使用八步足與雙螯、貼底緩行，未模擬的腐食不轉成主動追殺魚。抹香鯨在合法深水覓食期偏好附近合適的魷魚，包括新增的美洲大赤魷；追逐垂直差較大的獵物時同步調整前進與下潛，仍保留上浮換氣優先。[水族館魷魚飼育](https://www.montereybayaquarium.org/about-us/stories/raising-cephalopods)、[MBARI 魷魚研究](https://www.mbari.org/news/anthology-of-deep-sea-squids/)、[鸚鵡螺](https://www.aquariumofpacific.org/onlinelearningcenter/species/chambered_nautilus/)、[日本蜘蛛蟹](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/japanese-spider-crab)

重傷的魚在真正受擊後會留下短暫血味，讓附近肉食鯊魚先游往舊受傷位置，再依實際可見與可達獵物捕食。玩家及 NPC 均適用；單純中毒、已死、被捕、無敵或吃食恢復到門檻以上不持續誘引。這是有範圍及時間限制的遊戲簡化，沒有瞬間召喚鯊魚、全圖感應或血味本身的額外扣血。現實中的氣味傳播取決於來源、距離及水流擴散，不能把「一滴血引來整個海洋」當成生物學。[夏威夷自然資源部：鯊魚感官](https://dlnr.hawaii.gov/sharks/about-sharks/senses/)、[Monterey Bay Aquarium：鯊魚迷思](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/sharks)

自然捕食成功會由獵手吃掉獵物並進入飽食期，不能再生成第二份肉或給旁觀玩家金幣、經驗。防禦造成的擊殺留下唯一肉塊；玩家自行擊敗的肉塊仍按原有規則保留。追逐時長、休息與飽食期限制連續攻擊，配合原有分層補充維持可探索的海域，不模擬完整繁殖、能量收支或族群演化。

食性參考：太平洋黑鮪捕食魚與魷魚；抹香鯨在深潛時捕食魷魚及魚類，隨後必須浮面呼吸；藍鯨以磷蝦為主。鯨鯊會濾食浮游動物與小魚，成體翻車魚則主要吃膠質動物。[NOAA 太平洋黑鮪](https://www.fisheries.noaa.gov/species/pacific-bluefin-tuna)、[抹香鯨](https://www.fisheries.noaa.gov/species/sperm-whale)、[藍鯨](https://www.fisheries.noaa.gov/species/blue-whale)、[Georgia Aquarium 鯨鯊](https://www.georgiaaquarium.org/animal/whale-shark/)、[Monterey Bay Aquarium 翻車魚](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/ocean-sunfish)

## 鯊魚外型與游姿

沿岸鯊魚、六種新增肉食鯊、玩家黑鰭礁鯊及鯨鯊共九種模型，使用連續收束至尾柄的身體、較小的側眼、貼皮鰓裂及薄而後掠的鰭。腹側較淡，鯊尾以左右側擺推進；胸鰭主要做姿態調整，不像鳥翼持續拍打。幅度、節奏與速度反應是遊戲的可讀性調校，不聲稱重現每個物種的實測運動學。[Florida Museum：魚類如何游泳](https://www.floridamuseum.ufl.edu/discover-fish/fish/how-fish-swim/)、[AMNH：鯊魚](https://www.amnh.org/explore/ology/marine-biology/all-about-sharks)

- 大青鯊保留纖長身體、長胸鰭和較後方的第一背鰭；尖吻鯖鯊以尖吻、尾柄側稜與近新月形尾鰭辨識，游姿偏重後段推進。[大青鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/blue-shark/)、[尖吻鯖鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/shortfin-mako/)
- 紅肉丫髻鮫的頭部前緣帶弧度與凹刻，眼睛位於兩端；虎鯊採厚實前軀、寬鈍吻及較柔和的側身條紋。[紅肉丫髻鮫](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/scalloped-hammerhead/)、[虎鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/tiger-shark/)
- 哥布林鯊採長扁吻、兩枚較小圓背鰭與較長上尾葉，平常游泳時口部收攏；六鰓鯊有六道鰓裂、較寬鈍頭形與單枚靠後背鰭。[哥布林鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/goblin-shark/)、[六鰓鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/bluntnose-sixgill-shark/)
- 玩家黑鰭礁鯊有深色鰭尖；鯨鯊使用寬扁頭、前端大口、身側縱稜和淺色斑點。鯨鯊仍是濾食及避讓型生物，不因共用鯊魚動畫而變成追咬玩家的掠食者。[黑鰭礁鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/blacktip-reef-shark/)、[鯨鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/whale-shark/)

## 外海與岩礁主動捕食

劍旗魚、太平洋黑鮪、鬼頭刀、海鱔、獅子魚、豹紋石斑魚、大梭魚與浪人鰺現在會將合適體型的玩家視為魚類獵物，不必先被咬才出手。搜尋同時考慮水層、墨霧、海床、有效體型與目標距離，較近的 NPC 也能成為獵物；追逐鎖定後不因玩家出現就突然換目標。進食後沿用飽足期，被攻擊則優先使用受傷反應。

劍旗魚與黑鮪追近後加速突進，鬼頭刀以短程追咬表現，海鱔的追逐距離較短。接近後先短暫蓄勢，再朝當時瞄準的方向突進；不在突進途中無限轉彎追著玩家。只有身體移動路徑確實接觸才造成一次傷害，失去目標、超出追程或出手後會休息。長吻仍不擴大劍旗魚的碰撞傷害。警示只在實際鎖定自己的玩家身上提示閃避，追逐別的生物則顯示該獵物。

這四類的食性提供設計依據：劍旗魚捕食魚與頭足類，黑鮪吃魚、魷魚等，鬼頭刀在海洋上層捕食小魚等動物，海鱔食物包含魚、甲殼類與章魚。玩家是虛構魚類，主動攻擊條件、追逐時長與傷害是遊戲規則，並非對人類的自然攻擊性。鯨鯊、藍鯨、翻車魚、草食魚等不因這次調整變成追殺玩家的敵人。[Florida Museum 劍旗魚](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/swordfish/)、[NOAA 太平洋黑鮪](https://www.fisheries.noaa.gov/species/pacific-bluefin-tuna)、[NOAA 鬼頭刀](https://www.fisheries.noaa.gov/species/atlantic-mahi-mahi/resources)、[Florida Aquarium 海鱔](https://www.flaquarium.org/explore/habitats/coral-reefs/moray-eel/)

## 深海主動捕食

暮光帶起（內部深度 1,200，顯示 200 m），深海鮟鱇、蝰魚、龍魚、長尾吞鰻與尖牙魚會主動選擇附近較小的玩家，先轉向蓄勢，再沿瞄準方向短距離衝咬，接著恢復；不必先被玩家咬才反應。大王魷魚保留兩條捕食觸腕的攻擊方式。每種生物仍遵守原有棲地，不把深海巨物移到八千公尺，也不讓海豬、小飛象章魚或吸血烏賊主動追殺玩家。

魚類蓄勢 0.75 秒、衝咬最多 1.2 秒、恢復 3 秒；傷害只有在身體移動路徑真正碰到玩家時結算。體型傷害為 34／60／100：有效捕食體型與玩家體型之比達 1.5 為 60，達 2.2 為 100，足以擊敗滿血小魚。大王魷魚畫面尺寸包含長腕，因此使用 0.25 的有效體型係數，傷害仍必須由真實觸腕掃掠命中；成長魚有更大的存活空間。這些比例、速度與秒數是遊戲平衡值。

攻擊保留閃避、地形與墨霧遮斷，不穿海床、不遠端扣血，也不疊加在被魚鉤、漁網或海鷗捕獲的玩家身上。所有新傷害由伺服器結算；死亡原因顯示捕食者名稱。

生態依據是食性及伏擊方式：蝰魚捕食小魚與無脊椎；龍魚偏好伏擊；尖牙魚雖外表兇猛，仍是小型伏擊者；長尾吞鰻以小魚為食。這不代表所有深海生物都比淺海生物兇猛，也不把遊戲數值當作實測攻擊力。[MBARI 蝰魚](https://www.mbari.org/animal/pacific-viperfish/)、[龍魚](https://www.mbari.org/animal/dragonfish/)、[尖牙魚](https://www.mbari.org/animal/fangtooth/)、[長尾吞鰻](https://www.mbari.org/animal/whiptail-gulper-eel/)

## 逃跑與反擊

小魚和蝦遇到附近玩家會逃離，速度仍低於玩家的正常游速，讓追逐可以完成；海星留在海床。河魨與岩礁蟹具有近身防禦，先顯示預警再出手，之後進入冷卻。只有出手期間實際碰到目標才造成 12 點傷害；鯷魚、沙丁魚等不會因此變成主動獵食玩家的魚。反擊範圍、傷害與時間均為遊戲設定，並非真實攻擊率。

- 岩礁蟹使用側行、雙鉗與貼底移動，選用 10–90 m 的遊戲棲地。岩蟹類生活在岩礁、海藻床或軟底，實際深度隨物種而異；本作以岩礁族群為參考。[California Department of Fish and Wildlife 無脊椎動物棲地](https://wildlife.ca.gov/Conservation/Marine/Life-History-Invertebrates)
- 礁區章魚以小型底棲個體呈現，選用 10–200 m，外觀使用圓形外套膜與八條軟腕。以太平洋巨型章魚的形態與噴水移動為參考，遇到威脅時噴墨並短暫加速逃離。章魚利用墨汁形成暫時視覺屏障是生態參考；遊戲採 5 秒墨霧、8 秒個體噴墨冷卻、近距離仍可察覺的簡化規則，不模擬完整感官、墨汁化學作用或洞穴躲藏。[Monterey Bay Aquarium 章魚與防禦](https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/giant-pacific-octopus)
- 河魨有融合成硬喙的牙齒，也會膨脹防禦；本作以近身反咬和食用毒性表現兩種風險。[NOAA 黑斑河魨](https://oceantoday.noaa.gov/weirdanimals_blackspottedpufferfish/)

墨霧擋在捕食者與玩家之間時，距離大於 80 遊戲單位的追蹤會暫時停止；較近仍能察覺、實際接觸仍扣血。這是提供逃生窗口的遊戲設定，不代表真實鯊魚只靠視覺捕食。章魚噴射 0.8 秒後恢復 3 秒，受咬不會無限重置逃跑。海草與珊瑚的鏡頭遮擋淡出只幫玩家看清自己的魚，不提供生態隱身效果。

大王魷魚、玻璃魷魚與深海小魷魚加入伸長捕食觸腕的攻擊及受擊噴墨逃逸。攻擊先蓄勢，再伸出兩條捕食觸腕，最後收回；瞄準與接觸分開計算，玩家可離開原瞄準方向躲避。八條較短的腕與兩條捕食觸腕分別呈現，不把整隻動物拉長，也不使用瞬間必中範圍傷害。觸腕射程、傷害與冷卻仍是遊戲設定；這不代表現實各類魷魚均會獵食所有魚種。

本次平衡值為蓄勢 0.75 秒、伸出 0.25 秒、回收 0.4 秒，之後冷卻 5 秒；射程依體型限制在 140–620 遊戲單位。小型魷魚命中扣 12 生命，大王魷魚在深海套用上面的 34／60／100 體型傷害，同一次抓擊只結算一次。自然抓擊只選比自己小的玩家；被魚鉤、漁網或海鷗抓住的玩家不再同時被觸腕傷害。受咬後以墨霧和 1.2 秒噴射撤離，個體噴墨與噴射有 8 秒冷卻，不能靠連續受擊刷新。

大王魷魚以兩條長捕食觸腕抓獵物，漏斗可排墨並噴射移動；玻璃魷魚也有噴墨後快速離開的觀察。深海小魷魚參考的 Bathyteuthis berryi 在約 1,342–1,424 m 曾被觀察到排墨和噴射逃逸，並非只有淺海頭足類會噴墨。吸血烏賊、大鰭魷魚及小飛象章魚不套用本次黑墨攻擊套件。[Smithsonian 大王魷魚解剖](https://ocean.si.edu/ocean-life/invertebrates/giant-squid-anatomy)、[大王魷魚](https://ocean.si.edu/ocean-life/invertebrates/giant-squid)、[MBARI 玻璃魷魚](https://www.mbari.org/animal/glass-squid/)、[Bush 2009 深海魷魚防禦行為，第二章](https://escholarship.org/content/qt526816j9/qt526816j9_noSplash_6960c8724e08748b1c8a3f0e6a92b759.pdf)

## 毒性、生命與天氣

生命改為 100 點血條。鯊魚等捕食者接觸受擊扣 34，新增近身防禦反擊扣 12；健康食物恢復少量生命，成長也能回血。黑斑河魨擊敗後的肉仍有毒：靠近會有提示，只有成功吃下才中毒，毒素按時間扣血。重複吃毒食只刷新時長，不無限疊加；毒食那一餐及其觸發的成長不回血。6 秒、每秒 4 點的毒傷是遊戲平衡值，**不是現實毒理模型**。外觀差異與 UI 警告是遊戲辨識工具，不表示現實毒性可單憑外觀判定。[NOAA 黑斑河魨](https://oceantoday.noaa.gov/weirdanimals_blackspottedpufferfish/)

晴天、陰天、暴風與日夜分開運作。陰天末段預告暴風，暴風時表層水流增強並暫停新的拋投，較深處的影響遞減。這是用來提供移動和避險選擇的簡化天候，不模擬完整海洋氣象。原有洋流、覓食群與捕魚事件仍保留。

每趟海域的探索目標依已抵達水層引導下一步；海床剖面協助尋找往深處的路，並明示所有體型都能下潛。附近生物提示顯示活物生命、捕食行為與體型懸殊的致命風險，戰利品則提示可食或有毒。

## 受傷後的避敵與防禦

鯨鯊採避離反應：受擾動時可轉向、下潛和加速，並不因為名字含「鯊」就追咬玩家。這個方向參考原始接近干擾實驗；研究支持行為變化，沒有提供本作可直接套用的固定逃跑極速。[Montero-Quintana 等，Oryx：鯨鯊對接近干擾的反應](https://www.cambridge.org/core/journals/oryx/article/ecotourism-impacts-on-the-behaviour-of-whale-sharks-an-experimental-approach/FA9F7DA6190C09714ADF1D9700217C9E)

Georgia Aquarium 也記錄鯨鯊受驚時可短暫大幅加速，但不能長時間維持高速。因此本作採有限爆發及恢復，避免永遠全速逃離。[Georgia Aquarium 鯨鯊](https://www.georgiaaquarium.org/animal/whale-shark/)

翻車魚是主動游泳的魚，靠背鰭與臀鰭同步擺動推進。小樣本紀錄的巡游速度為 0.4–0.7 m/s，也觀察到一隻短暫加速至 2.4 m/s，不能把牠描述成只能隨水漂浮或永遠慢游。本作將牠的逃離速度設得比鯨鯊低，但仍有明顯加速與鰭部動作；這個相對排序是遊戲調校，並非兩種魚的實測極速比較。[Watanabe 與 Sato，PLOS ONE：翻車魚推進與游動研究](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0003446)

受傷後的反應依物種配置，再以個體大小調整有限的逃跑倍率：同種較大個體有較快的爆發，但不同物種仍保留游動能力差異。遊戲中的速度、體型倍率、反應持續時間、爆發與恢復節奏均為平衡值，不代表所有動物都遵守同一條體型與極速定律。大型個體的轉彎和地形空間也需要納入，避免把鯨鯊做成原地瞬間轉頭的高速小魚。慢速底棲動物仍保留各自的移動方式，不能為了「被打就逃」讓海星、海膽像魚一樣衝刺。

抹香鯨受到攻擊時，生命較充足、仍在覓食且不需立即上浮時，可以轉向蓄勢並有限地防禦反擊；傷重或不適合回擊時則撤離，若所在水層與海床允許，會向更深處游走。正在上浮或呼吸時優先完成換氣，不因受傷或吃到獵物而重置呼吸循環。撤離是連續游動，仍受轉向、速度、合法棲地與完整身體碰撞限制。

真實抹香鯨具有防禦行為，例如遭掠食者攻擊時群體以尾部朝外的方式保護較弱個體。本作沒有模擬這種群體防禦陣形；個體的反擊選擇、傷害與深潛撤離條件是玩法簡化，不宣稱真實抹香鯨被任何小魚咬到都會追擊。[NOAA 抹香鯨防禦與深潛](https://www.fisheries.noaa.gov/feature-story/sperm-whales-revealing-mysteries-deep)

## 咬擊、戰利品與傷勢

不論玩家與目標的相對體型，海洋 NPC 均可被攻擊，其他玩家仍是不能互傷的同伴。活體先扣血，擊敗後變成小肉塊；碰到活體不會直接吞食，攻擊也不直接給成長。肉塊沒有體型門檻，毒性跟隨來源保留。大魚有更多生命，玩家成長增加每口攻擊力；任意挑戰不代表小魚能安全正面擊敗鯊魚。

低於或等於 30% 生命時顯示傷勢。流血粒子用來傳達實體受傷，不會另外施加持續傷害；單純中毒不會產生肉體流血標記。血霧、生命值、攻擊力、命中範圍和肉塊期限均是遊戲表現與平衡設定。

新生魚選在西側淺灘，附近提供少量低生命的小型獵物；新生成的大型生物與捕食者盡量避開該區。現有生物不因玩家加入而被搬走，仍可能自然游入；離開淺灘後風險逐步提高。

## 可操作的現生魚

選魚以海鱸、鯖魚、梭魚、黑鰭礁鯊與大型石斑的形態作為玩法原型。鯖魚用流線體形與背部條紋、梭魚用細長輪廓、礁鯊用鯊形鰭及鰓裂、石斑用厚實頭身與斑點區別；游速、咬力、衝刺消耗與體型倍率均為遊戲平衡值，不聲稱是物種測量數據。

現實中的海鱸、石斑、梭魚與礁鯊各有棲地和食性；鯖魚群游、取食範圍也不同。本作將海洋魚類濃縮進共用海域，未模擬所有物種專一食譜、區域分布、繁殖或成長年齡。個體成長與跨局解鎖不是生物演化；選魚在開始或重生時發生，不把活魚瞬間變成另一個物種。參考：[NOAA 海鱸](https://www.fisheries.noaa.gov/species/black-sea-bass/resources)、[NOAA 鯖魚](https://www.fisheries.noaa.gov/species/atlantic-mackerel)、[Florida Museum 梭魚](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/great-barracuda/)、[Florida Museum 黑鰭礁鯊](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/blacktip-reef-shark/)。

依使用者決定不加入史前巨獸。海洋版也不把淡水食人鯧或水生昆蟲列為自然海水生物；後續若增加淡水環境，需另設合理生態。

## 成長後的海面狩獵

捕鳥和翻船是成長後的玩法延伸。實際體型達 28 時解鎖捕鳥，達 46 時解鎖撞翻小型漁船；預設海鱸對應第三與第五個成長階段，體型倍率較大的魚能提早達標。這些數值、魚與人船的比例及掀船能力都是遊戲設定，不宣稱所有現實魚種長大後就能做到。

小魚仍可能在躍出海面時遭海鷗叼住並掙扎逃脫；達到捕鳥體型後，海鷗不再把玩家當成可叼走的小魚。大魚可以跳得較高，在原本的拋物線飛行中朝嘴前的飛鳥咬擊；轉頭不會改變空中速度，也不能藉此追咬水下生物。捕食成功時直接吞食海鷗，落水者仍遵循先擊敗、再吃掉肉塊的規則。

翻船須在海面附近以衝刺實際撞中船底。船先搖晃再翻覆，漁夫連續拋出並落水，之後在水面游動。這是簡化的遊戲動作與碰撞，不是船舶穩定性、人體或流體模擬。畫面使用原有程序模型與普通戰利品肉塊，重點是追逐、躲避與成長。

## 拋網與鉤餌

拋網參照圓形網片、加重外緣、手繩與收口線的構造：拋開後外緣下沉，拉動繩線時底口收攏，形成可提起的網袋。遊戲以同一網罩剖面呈現網目與捕捉範圍，取消原本碰網反覆扣血的球形區域。參考 [FAO 小型漁具教學](https://www.fao.org/fishery/static/FAO_Training/FAO_Training/General/x6709e/x6709e08.htm) 及 [NOAA 夏威夷拋網漁業](https://www.fisheries.noaa.gov/national/marine-mammal-protection/hawaii-throw-net-cast-net-fishery-mmpa-list-fisheries)。

下沉速度、收口時間、魚體包覆與捕獲條件為可遊玩的簡化，不是布料、流體或漁業效率模擬。漁網尚開時可逃離，閉合後不能靠衝刺咬斷尼龍。鉤餌縮成餌覆住小鉤彎的比例；只從實際漁夫動作、拋投與水花判斷危險，沒有預先落點光圈、倒數或拋投提示。
