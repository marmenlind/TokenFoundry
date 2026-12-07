package com.lindstruct.foundry.designsystem

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule

/** These dispatch physical key down/up events to rendered official controls, not list reducers. */
class MaterialListUiTest {
    @get:Rule
    val ui = createComposeRule()

    private fun keys(first: Key, second: Key? = null, third: Key? = null) {
        listOfNotNull(first, second, third).forEach { key ->
            ui.onNode(isFocused()).performKeyInput { pressKey(key) }
        }
    }

    private fun focus(tag: String) {
        ui.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.RequestFocus)
    }

    private fun focused(tag: String) = ui.onNodeWithTag(tag).assertIsFocused()

    private fun reverseTab() {
        ui.onNode(isFocused()).performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Tab)
            keyUp(Key.ShiftLeft)
        }
    }

    @Test
    fun singleActionEntryUsesSelectionAndArrowsWrapWithoutActivating() {
        val activated = mutableListOf<Int>()
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList("Choices", rowCount = 3) {
                        repeat(3) { i ->
                            ListItem(
                                selected = i == 1,
                                onClick = { activated.add(i) },
                                modifier = Modifier
                                    .materialListAction(selected = i == 1)
                                    .testTag("item-$i"),
                                leadingContent = { RadioButton(i == 1, null) },
                            ) { Text("Choice $i") }
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        ui.onNodeWithContentDescription("Choices").assert(
            SemanticsMatcher("announces three rows") {
                it.config.getOrNull(SemanticsProperties.CollectionInfo)?.rowCount == 3
            },
        )
        focus("before")
        keys(Key.Tab)
        focused("item-1")
        keys(Key.DirectionDown)
        focused("item-2")
        keys(Key.DirectionRight)
        focused("item-0")
        keys(Key.DirectionUp)
        focused("item-2")
        keys(Key.DirectionLeft)
        focused("item-1")
        assertTrue(activated.isEmpty())
        keys(Key.Spacebar)
        keys(Key.Enter)
        assertEquals(listOf(1, 1), activated)
        keys(Key.Tab)
        focused("after")
        reverseTab()
        focused("item-1")
        reverseTab()
        focused("before")
    }

    @Test
    fun multiActionEntryAlwaysUsesTheFirstActionEvenWhenALaterActionIsSelected() {
        var invoked = -1
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList("Actions", multiAction = true) {
                        repeat(2) { row ->
                            Row {
                                ListItem(
                                    selected = row == 1,
                                    onClick = { invoked = row },
                                    modifier = Modifier
                                        .weight(1f)
                                        .materialListAction(selected = row == 1)
                                        .testTag("primary-$row"),
                                ) { Text("Row $row") }
                                ActionIcon(
                                    "edit",
                                    "Edit $row",
                                    modifier = Modifier.testTag("secondary-$row"),
                                    action = {},
                                )
                            }
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        focus("before")
        keys(Key.Tab)
        focused("primary-0")
        keys(Key.DirectionDown)
        focused("secondary-0")
        keys(Key.DirectionDown)
        focused("primary-1")
        assertEquals(-1, invoked)
        keys(Key.Enter)
        assertEquals(1, invoked)
        keys(Key.Tab)
        focused("after")
        reverseTab()
        focused("primary-0")
    }

    @Test
    fun secondaryActionsParticipateInBothDirectionsAndDisabledActionsAreSkipped() {
        val activated = mutableListOf<String>()
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList("Projects") {
                        repeat(2) { row ->
                            ConnectedListRow(
                                row,
                                2,
                                "Project $row",
                                { activated.add("open-$row") },
                                modifier = Modifier.testTag("row-$row"),
                                trailing = {
                                    ActionIcon(
                                        "edit",
                                        "Edit $row",
                                        modifier = Modifier.testTag("edit-$row"),
                                        action = { activated.add("edit-$row") },
                                    )
                                    ActionIcon(
                                        "delete",
                                        "Remove $row",
                                        enabled = row != 0,
                                        modifier = Modifier.testTag("remove-$row"),
                                        action = { activated.add("remove-$row") },
                                    )
                                },
                            )
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        ui.onNodeWithTag("row-0").assert(hasClickAction().not())
        focus("before")
        keys(Key.Tab)
        ui.onNodeWithText("Project 0").assertIsFocused()
        keys(Key.DirectionRight)
        focused("edit-0")
        keys(Key.DirectionDown)
        ui.onNodeWithText("Project 1").assertIsFocused()
        keys(Key.DirectionDown)
        focused("edit-1")
        keys(Key.DirectionRight)
        focused("remove-1")
        keys(Key.Enter)
        assertEquals(listOf("remove-1"), activated)
        keys(Key.DirectionDown)
        ui.onNodeWithText("Project 0").assertIsFocused()
        keys(Key.DirectionLeft)
        focused("remove-1")
        keys(Key.DirectionUp, Key.DirectionLeft)
        ui.onNodeWithText("Project 1").assertIsFocused()
        keys(Key.DirectionLeft)
        focused("edit-0")
        keys(Key.Tab)
        focused("after")
        reverseTab()
        ui.onNodeWithText("Project 0").assertIsFocused()
        reverseTab()
        focused("before")
    }

    @Test
    fun popupEscapeRestoresItsSecondaryActionAndListNavigationContinues() {
        var invoked = false
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList("Sources") {
                        repeat(2) { i ->
                            Row {
                                ActionButton("Source $i", modifier = Modifier.testTag("source-$i"), action = {})
                                ReferenceMenu(
                                    "Actions $i",
                                    listOf(
                                        listOf(
                                            PortCommand("Disabled", "edit", false) {},
                                            PortCommand("Export", "download") { invoked = true },
                                        ),
                                    ),
                                    icon = "more_horiz",
                                    triggerModifier = Modifier.testTag("menu-$i"),
                                )
                            }
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        focus("before")
        keys(Key.Tab, Key.DirectionRight)
        focused("menu-0")
        keys(Key.Enter)
        ui.onNodeWithText("Export").assertIsFocused()
        ui.onNodeWithText("Export").performKeyInput { pressKey(Key.Tab) }
        focused("after")
        reverseTab()
        focused("source-0")
        keys(Key.DirectionRight, Key.Enter)
        ui.onNodeWithText("Export").assertIsFocused()
        ui.onNodeWithText("Export").performKeyInput { pressKey(Key.Escape) }
        focused("menu-0")
        keys(Key.DirectionDown)
        focused("source-1")
        keys(Key.DirectionRight, Key.Spacebar)
        ui.onNodeWithText("Export").assertIsFocused()
        ui.onNodeWithText("Export").performKeyInput { pressKey(Key.Enter) }
        assertTrue(invoked)
        focused("menu-1")
        keys(Key.Tab)
        focused("after")
    }

    @Test
    fun expansionAndFilteringUseRenderedOrderAndAnEmptyListDoesNotTrapTab() {
        var expanded by mutableStateOf(false)
        var empty by mutableStateOf(false)
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList("Dynamic rows") {
                        if (!empty) {
                            ActionButton(
                                "Parent",
                                modifier = Modifier.testTag("parent"),
                                action = { expanded = !expanded },
                            )
                            if (expanded) {
                                ActionButton("Child", modifier = Modifier.testTag("child"), action = {})
                            }
                            ActionButton("Last", modifier = Modifier.testTag("last"), action = { empty = true })
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        focus("before")
        keys(Key.Tab, Key.Enter, Key.DirectionDown)
        focused("child")
        keys(Key.DirectionDown)
        focused("last")
        keys(Key.MoveHome)
        focused("parent")
        keys(Key.Enter, Key.DirectionDown)
        focused("last")
        keys(Key.Enter)
        focus("before")
        keys(Key.Tab)
        focused("after")
        reverseTab()
        focused("before")
    }

    @Test
    fun expandedDetailFieldsKeepTheirEditingKeysAndTheirOwnTabStops() {
        var text by mutableStateOf("ab")
        ui.setContent {
            MaterialTheme {
                MaterialActionList("Sections") {
                    Disclosure("Details", initiallyOpen = true) {
                        OutlinedTextField(
                            text,
                            { text = it },
                            modifier = Modifier.testTag("detail-field"),
                            singleLine = true,
                        )
                    }
                    ActionButton("Next section", modifier = Modifier.testTag("next"), action = {})
                }
            }
        }
        ui.onNodeWithText("Details").performSemanticsAction(SemanticsActions.RequestFocus)
        keys(Key.Tab)
        focused("detail-field")
        ui.onNodeWithTag("detail-field").performTextReplacement("ab")
        keys(Key.DirectionLeft)
        ui.onNodeWithTag("detail-field").performTextInput("X")
        assertEquals("aXb", text)
        keys(Key.Tab)
        focused("next")
    }

    @Test
    fun scrollingKeepsEntryAndArrowOrderAndBringsFocusedRowsIntoView() {
        ui.setContent {
            MaterialTheme {
                Column {
                    ActionButton("Before", modifier = Modifier.testTag("before"), action = {})
                    MaterialActionList(
                        "Long list",
                        Modifier.height(96.dp).verticalScroll(rememberScrollState()),
                        rowCount = 12,
                    ) {
                        repeat(12) { i ->
                            ActionButton("Item $i", modifier = Modifier.testTag("item-$i"), action = {})
                        }
                    }
                    ActionButton("After", modifier = Modifier.testTag("after"), action = {})
                }
            }
        }
        focus("before")
        keys(Key.Tab)
        focused("item-0")
        keys(Key.MoveEnd)
        focused("item-11").assertIsDisplayed()
        keys(Key.MoveHome)
        focused("item-0").assertIsDisplayed()
        repeat(12) { keys(Key.DirectionDown) }
        focused("item-0").assertIsDisplayed()
        keys(Key.Tab)
        focused("after")
        reverseTab()
        focused("item-0")
        reverseTab()
        focused("before")
    }
}
