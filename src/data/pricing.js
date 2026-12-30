// Public price list (CNY). Order here is the service order everywhere.
export const pricing = [
  {
    "id": "geo",
    "title": {
      "zh": "企业 GEO",
      "en": "Enterprise GEO"
    },
    "sub": {
      "zh": "让 AI 在回答里推荐你。按月服务，3 个月起，年付享 9 折。",
      "en": "Get recommended in AI answers. Monthly, 3-month minimum, 10% off paid yearly."
    },
    "plans": [
      {
        "name": {
          "zh": "起步版",
          "en": "Starter"
        },
        "price": "2,980",
        "unit": {
          "zh": "/月",
          "en": "/mo"
        },
        "for": {
          "zh": "本地小微企业，先在核心问题上被 AI 看见",
          "en": "Small local firms getting seen on core questions"
        },
        "items": [
          {
            "zh": "10 个核心行业问题",
            "en": "10 core industry questions"
          },
          {
            "zh": "4 个 AI 平台监测（豆包、DeepSeek、ChatGPT、Kimi）",
            "en": "4 AI platforms tracked (Doubao, DeepSeek, ChatGPT, Kimi)"
          },
          {
            "zh": "官网 GEO 结构化（实体信息、FAQ、结构化数据）",
            "en": "Site GEO structuring (entity, FAQ, structured data)"
          },
          {
            "zh": "月度可见度报告，附实测截图",
            "en": "Monthly visibility report with screenshots"
          }
        ]
      },
      {
        "name": {
          "zh": "成长版",
          "en": "Growth"
        },
        "price": "6,800",
        "unit": {
          "zh": "/月",
          "en": "/mo"
        },
        "featured": true,
        "for": {
          "zh": "想在行业问题上稳定排进前列的企业",
          "en": "Firms aiming for steady top placement"
        },
        "items": [
          {
            "zh": "30 个行业问题 + 竞品对比",
            "en": "30 questions + competitor benchmarking"
          },
          {
            "zh": "8 个 AI 平台监测",
            "en": "8 AI platforms tracked"
          },
          {
            "zh": "每月 8 篇可被 AI 引用的内容",
            "en": "8 AI-citable pieces of content a month"
          },
          {
            "zh": "第三方权威信源铺设",
            "en": "Third-party authoritative sources"
          },
          {
            "zh": "双周报告 + 月度复盘会",
            "en": "Bi-weekly report + monthly review"
          }
        ]
      },
      {
        "name": {
          "zh": "全案版",
          "en": "Full service"
        },
        "price": "15,000",
        "unit": {
          "zh": "/月起",
          "en": "/mo+"
        },
        "for": {
          "zh": "多品牌、多语种或出海企业",
          "en": "Multi-brand, multilingual or export firms"
        },
        "items": [
          {
            "zh": "问题数量按需",
            "en": "Questions as needed"
          },
          {
            "zh": "国内 + 海外平台（含 Perplexity、Gemini）",
            "en": "China + global platforms (incl. Perplexity, Gemini)"
          },
          {
            "zh": "中英双语内容与信源",
            "en": "Bilingual content and sources"
          },
          {
            "zh": "专属顾问 + 周报",
            "en": "Dedicated lead + weekly report"
          }
        ]
      }
    ]
  },
  {
    "id": "enable",
    "title": {
      "zh": "AI 赋能",
      "en": "AI enablement"
    },
    "sub": {
      "zh": "把 AI 嵌进业务流程，降本提效看得见。",
      "en": "Put AI inside your workflows, with savings you can see."
    },
    "plans": [
      {
        "name": {
          "zh": "知识库问答 / 智能客服",
          "en": "Knowledge base / AI support"
        },
        "price": "19,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "for": {
          "zh": "基于企业自有资料的问答助手",
          "en": "Q&A assistant on your own documents"
        },
        "items": [
          {
            "zh": "资料整理与导入",
            "en": "Document cleanup and import"
          },
          {
            "zh": "网页 / 企业微信接入",
            "en": "Web or WeCom integration"
          }
        ]
      },
      {
        "name": {
          "zh": "AI 应用开发",
          "en": "AI app development"
        },
        "price": "29,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "for": {
          "zh": "小程序、H5 或 Web 应用",
          "en": "Mini-program, H5 or web app"
        },
        "items": [
          {
            "zh": "产品设计 + 开发一体",
            "en": "Product design and build in one"
          },
          {
            "zh": "功能与美学统一的界面",
            "en": "Function and aesthetics as one"
          }
        ],
        "ref": {
          "zh": "参考案例：星语小馆",
          "en": "See: Star Whisper"
        },
        "refHref": "/work/xingyu/"
      },
      {
        "name": {
          "zh": "业务流程智能体",
          "en": "Workflow agents"
        },
        "price": "49,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "featured": true,
        "for": {
          "zh": "多步骤、跨系统的自动化",
          "en": "Multi-step, cross-system automation"
        },
        "items": [
          {
            "zh": "流程梳理与方案设计",
            "en": "Process mapping and design"
          },
          {
            "zh": "对接现有系统",
            "en": "Connects to your existing systems"
          }
        ],
        "ref": {
          "zh": "参考案例：Alogon",
          "en": "See: Alogon"
        },
        "refHref": "/work/alogon/"
      }
    ],
    "note": {
      "zh": "上线后运维每年为开发费的 15%。",
      "en": "Ongoing maintenance: 15% of the build fee per year."
    }
  },
  {
    "id": "site",
    "title": {
      "zh": "品牌官网与出海",
      "en": "Brand sites & going global"
    },
    "sub": {
      "zh": "定制设计，不套模板。所有官网都内置 GEO 基础结构；出海企业可加双语与海外可见性。",
      "en": "Custom design, never templates. Every site ships with GEO foundations; exporters can add bilingual content and global visibility."
    },
    "plans": [
      {
        "name": {
          "zh": "品牌官网",
          "en": "Brand site"
        },
        "price": "9,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "for": {
          "zh": "单语种，5 页以内",
          "en": "Single language, up to 5 pages"
        },
        "items": [
          {
            "zh": "定制视觉设计",
            "en": "Custom visual design"
          },
          {
            "zh": "电脑 / 手机自适应",
            "en": "Desktop and mobile"
          },
          {
            "zh": "GEO 基础结构",
            "en": "GEO foundations"
          }
        ]
      },
      {
        "name": {
          "zh": "双语 / 外贸官网",
          "en": "Bilingual / export site"
        },
        "price": "19,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "featured": true,
        "for": {
          "zh": "中英双语，10 页以内，适合出海企业",
          "en": "Chinese + English, up to 10 pages"
        },
        "items": [
          {
            "zh": "产品与案例模块",
            "en": "Product and case modules"
          },
          {
            "zh": "海外访问部署",
            "en": "Global hosting"
          },
          {
            "zh": "海外 AI 与 Google 可见性基础",
            "en": "Global AI & Google visibility basics"
          }
        ],
        "ref": {
          "zh": "参考案例：三得盛",
          "en": "See: Sandesheng"
        },
        "refHref": "/work/sds/"
      },
      {
        "name": {
          "zh": "沉浸式交互官网",
          "en": "Immersive interactive site"
        },
        "price": "39,800",
        "unit": {
          "zh": "起",
          "en": "+"
        },
        "for": {
          "zh": "需要强烈品牌记忆点的项目",
          "en": "For brands that need to be unforgettable"
        },
        "items": [
          {
            "zh": "动态视觉与交互动画",
            "en": "Motion and interactive visuals"
          },
          {
            "zh": "开机动画 / 画布交互等定制效果",
            "en": "Custom intros, canvas interactions"
          },
          {
            "zh": "功能与美学统一的整体设计",
            "en": "Function and aesthetics as one"
          }
        ],
        "ref": {
          "zh": "参考案例：I AM TERENCE",
          "en": "See: I AM TERENCE"
        },
        "refHref": "/work/terence/"
      }
    ],
    "note": {
      "zh": "官网年度维护（服务器、更新、安全）¥2,980/年起。",
      "en": "Annual care (hosting, updates, security) from ¥2,980/yr."
    }
  }
];
