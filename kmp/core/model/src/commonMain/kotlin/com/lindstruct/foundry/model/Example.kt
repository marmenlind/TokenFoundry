package com.lindstruct.foundry.model

fun exampleSnapshot(): Snapshot = Snapshot(
    "Foundry example",
    listOf(
        Source(
            "tokens.json",
            """
            {
              "color": {
                "${'$'}type": "color",
                "primary": { "${'$'}value": { "colorSpace": "srgb", "components": [0.255, 0.373, 0.471] } },
                "surface": { "${'$'}value": { "colorSpace": "srgb", "components": [0.973, 0.976, 1] } },
                "accent": { "${'$'}value": "{color.primary}", "${'$'}description": "An alias retains its authored link." }
              },
              "space": {
                "${'$'}type": "dimension",
                "small": { "${'$'}value": { "value": 8, "unit": "px" } },
                "medium": { "${'$'}value": { "value": 16, "unit": "px" } },
                "large": { "${'$'}value": { "value": 24, "unit": "px" } }
              },
              "motion": {
                "duration": { "${'$'}type": "duration", "${'$'}value": { "value": 200, "unit": "ms" } },
                "easing": { "${'$'}type": "cubicBezier", "${'$'}value": [0.2, 0, 0, 1] },
                "transition": { "${'$'}type": "transition", "${'$'}value": { "duration": { "value": 200, "unit": "ms" }, "delay": { "value": 0, "unit": "ms" }, "timingFunction": [0.2, 0, 0, 1] } }
              },
              "text": {
                "family": { "${'$'}type": "fontFamily", "${'$'}value": ["Inter", "sans-serif"] },
                "weight": { "${'$'}type": "fontWeight", "${'$'}value": 400 },
                "body": { "${'$'}type": "typography", "${'$'}value": { "fontFamily": "Inter", "fontSize": { "value": 14, "unit": "px" }, "fontWeight": 400, "letterSpacing": { "value": 0, "unit": "px" }, "lineHeight": 1.5 } }
              },
              "border": { "${'$'}type": "border", "${'$'}value": { "color": "{color.primary}", "width": { "value": 1, "unit": "px" }, "style": "solid" } },
              "stroke": { "${'$'}type": "strokeStyle", "${'$'}value": "solid" },
              "shadow": { "${'$'}type": "shadow", "${'$'}value": { "color": "{color.primary}", "offsetX": { "value": 0, "unit": "px" }, "offsetY": { "value": 2, "unit": "px" }, "blur": { "value": 8, "unit": "px" }, "spread": { "value": 0, "unit": "px" } } },
              "gradient": { "${'$'}type": "gradient", "${'$'}value": [{ "color": "{color.primary}", "position": 0 }, { "color": "{color.surface}", "position": 1 }] },
              "opacity": { "${'$'}type": "number", "${'$'}value": 0.8 }
            }
            """.trimIndent() + "\n",
        ),
    ),
)

fun defaultValue(type: String): String = when (type) {
    "color" -> "#415F78"
    "dimension" -> "8 px"
    "duration" -> "200 ms"
    "number", "numberOrNone" -> "0"
    "boolean" -> "false"
    "string" -> ""
    "fontName" -> "Inter"
    "dimensionUnit" -> "px"
    "durationUnit" -> "ms"
    "lineCap" -> "butt"
    "colorSpace" -> "srgb"
    "hex" -> "#000000"
    "colorComponents" -> "[0,0,0]"
    "dashArray" -> """[{"value":0,"unit":"px"}]"""
    "gradientStop" -> """{"color":{"colorSpace":"srgb","components":[0,0,0]},"position":0}"""
    "shadowLayer" -> defaultValue("shadow")
    "fontFamily" -> "Inter"
    "fontWeight" -> "400"
    "cubicBezier" -> "[0.2, 0, 0, 1]"
    "strokeStyle" -> "solid"
    "border" -> """{"color":{"colorSpace":"srgb","components":[0,0,0]},"width":{"value":1,"unit":"px"},"style":"solid"}"""
    "transition" -> """{"duration":{"value":200,"unit":"ms"},"delay":{"value":0,"unit":"ms"},"timingFunction":[0.2,0,0,1]}"""
    "shadow" -> """{"color":{"colorSpace":"srgb","components":[0,0,0],"alpha":0.2},"offsetX":{"value":0,"unit":"px"},"offsetY":{"value":2,"unit":"px"},"blur":{"value":8,"unit":"px"},"spread":{"value":0,"unit":"px"}}"""
    "gradient" -> """[{"color":{"colorSpace":"srgb","components":[0,0,0]},"position":0},{"color":{"colorSpace":"srgb","components":[1,1,1]},"position":1}]"""
    "typography" -> """{"fontFamily":"Inter","fontSize":{"value":14,"unit":"px"},"fontWeight":400,"letterSpacing":{"value":0,"unit":"px"},"lineHeight":1.5}"""
    else -> "{}"
}
