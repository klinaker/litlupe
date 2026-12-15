package io.github.litlupe

import com.intellij.codeInspection.htmlInspections.HtmlUnknownAttributeInspection
import com.intellij.testFramework.fixtures.BasePlatformTestCase

class LitEventInspectionTest : BasePlatformTestCase() {
    fun testEventBindingsInInjectedHtml() {
        myFixture.addFileToProject("package.json", """{"dependencies":{"lit":"3.3.3"}}""")
        myFixture.addFileToProject("node_modules/lit/index.d.ts", "export declare const html: any;")
        val source =
            $$"""
            import { html } from 'lit';
            const handler = () => {};
            const view = html`<input @change=${(e: Event) => {}} badattr />
                <button @click="${handler}" @item-saved=${handler} @static="handler" @bare></button>`;
            function shadow(html: any) { return html`<input @shadow=${handler}>`; }
            """.trimIndent()
        assertEquals(setOf("badattr", "@static", "@bare", "@shadow"), unknownAttributes("view.ts", source))
    }

    fun testAdjacentExpressionsRemainInvalid() {
        val source =
            $$"""
            import { html } from 'lit';
            const a = () => {}, b = () => {};
            html`<button @click=${a}${b} @change="${a}${b}" @input="${a}${''}" @blur=${a}></button>`;
            """.trimIndent()
        assertEquals(setOf("@click", "@change", "@input"), unknownAttributes("view.ts", source))
    }

    fun testUnrelatedTemplatesAndPlainHtml() {
        val source = $$"import { html } from './other'; html`<input @change=${handler}>`;"
        assertEquals(setOf("@change"), unknownAttributes("other.ts", source))
        assertEquals(setOf("@click"), unknownAttributes("index.html", "<button @click='go()'></button>"))
    }

    fun testJavaScriptListenerValues() {
        val source =
            $$"""
            import { html } from 'lit-html';
            const handler = () => {};
            html`<input @input=${handler}/><button @click = '${handler}'
                @prefix="x${handler}" @suffix="${handler}x" ?disabled=${true}></button>`;
            """.trimIndent()
        assertEquals(setOf("@prefix", "@suffix", "?disabled"), unknownAttributes("view.js", source))
    }

    fun testAliasedAndNamespacedImports() {
        val source =
            $$"""
            import { html as view } from 'lit';
            import * as Lit from 'lit';
            view`<input @change=${handler} badalias>`;
            Lit.html`<button @click=${handler} badnamespace></button>`;
            """.trimIndent()
        assertEquals(setOf("badalias", "badnamespace"), unknownAttributes("view.ts", source))
    }

    private fun unknownAttributes(
        file: String,
        source: String,
    ): Set<String> {
        myFixture.enableInspections(HtmlUnknownAttributeInspection())
        myFixture.configureByText(file, source)
        return myFixture
            .doHighlighting()
            .filter { it.inspectionToolId == "HtmlUnknownAttribute" }
            .map { source.substring(it.startOffset, it.endOffset) }
            .toSet()
    }
}
